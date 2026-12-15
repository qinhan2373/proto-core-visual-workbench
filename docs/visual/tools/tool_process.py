"""Run a local build tool with a deadline and a disposable process tree."""
from concurrent.futures import CancelledError, FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import contextmanager, suppress
from itertools import islice
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
import tempfile
from threading import Event, Thread, local
from time import monotonic

_worker = local()


def run_parallel(function, items, *, max_workers):
    """Keep only one submitted item per slot and stop sibling tools on failure."""
    stopped = Event()

    def invoke(item):
        _worker.stopped = stopped
        try:
            if not stopped.is_set():
                function(item)
        finally:
            del _worker.stopped

    items = iter(items)
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        try:
            pending = {pool.submit(invoke, item) for item in islice(items, max_workers)}
            while pending:
                done, pending = wait(pending, return_when=FIRST_COMPLETED)
                for future in done:
                    future.result()
                pending.update(pool.submit(invoke, item) for item in islice(items, len(done)))
        except BaseException:
            stopped.set()
            pool.shutdown(wait=False, cancel_futures=True)
            raise


def _communicate(process, data, timeout):
    stopped = getattr(_worker, "stopped", None)
    if stopped is None:
        return process.communicate(data, timeout=timeout)
    deadline = monotonic() + timeout
    while True:
        if stopped.is_set():
            raise CancelledError()
        try:
            return process.communicate(data, timeout=max(0, min(0.1, deadline - monotonic())))
        except subprocess.TimeoutExpired as error:
            # Retrying communicate retains its captured output on both platforms.
            data = None
            if monotonic() >= deadline:
                raise subprocess.TimeoutExpired(process.args, timeout, error.output, error.stderr) from None

def _supervise(lifetime, status):
    # This process is the session and group leader. No PID from the caller
    # can select the group, and our own PID remains reserved until cleanup.
    if os.getpgrp() != os.getpid() or os.getsid(0) != os.getpid():
        raise RuntimeError("Tool supervisor requires a new session")
    os.set_inheritable(lifetime, False)
    os.set_inheritable(status, False)
    try:
        with os.fdopen(status, "r", encoding="utf-8", closefd=False) as config:
            tool = json.load(config)
        os.lseek(status, 0, os.SEEK_SET)
        os.ftruncate(status, 0)
        if select.select([lifetime], [], [], 0)[0]:
            return
        try:
            child = subprocess.Popen(**tool)
        except OSError as error:
            result = [None, error.errno, error.strerror, error.filename]
        else:
            while child.poll() is None:
                if select.select([lifetime], [], [], 0.05)[0]:
                    return
            result = [child.returncode]
        with os.fdopen(status, "w", encoding="utf-8") as output:
            json.dump(result, output)
    finally:
        os.killpg(os.getpgrp(), signal.SIGKILL)


def _posix_run(command, timeout, data, options):
    tool = {"shell": options.pop("shell", False)}
    for name in ("cwd", "executable"):
        value = options.pop(name, None)
        if value is not None:
            tool[name] = os.fsdecode(value)
    env = options.pop("env", None)
    if env is not None:
        tool["env"] = {os.fsdecode(key): os.fsdecode(value) for key, value in env.items()}
    if isinstance(command, (str, bytes, os.PathLike)):
        argv = os.fsdecode(command)
    else:
        argv = [os.fsdecode(arg) for arg in command]
    tool["args"] = argv
    reader, writer = os.pipe()
    try:
        with tempfile.TemporaryFile() as status:
            status.write(json.dumps(tool).encode())
            status.seek(0)
            supervisor = subprocess.Popen(
                [sys.executable, "-I", str(Path(__file__).resolve()),
                 str(reader), str(status.fileno())],
                start_new_session=True, pass_fds=(reader, status.fileno()), **options,
            )
            try:
                stdout, stderr = _communicate(supervisor, data, timeout)
            except subprocess.TimeoutExpired as error:
                raise subprocess.TimeoutExpired(command, timeout, error.output, error.stderr) from None
            finally:
                # EOF also reaches the supervisor when the caller dies during
                # Popen. Only the supervisor starts and terminates the tool.
                os.close(writer)
                writer = None
                with suppress(OSError, subprocess.TimeoutExpired):
                    supervisor.wait(timeout=3)
                for stream in (supervisor.stdin, supervisor.stdout, supervisor.stderr):
                    if stream is not None:
                        with suppress(OSError):
                            stream.close()
            status.seek(0)
            raw = status.read()
            if not raw:
                raise RuntimeError(f"Tool supervisor exited without a result ({supervisor.returncode})")
            result = json.loads(raw)
            if not isinstance(result, list):
                raise RuntimeError(f"Tool supervisor exited before reading its configuration ({supervisor.returncode})")
            if result[0] is None:
                raise OSError(*result[1:])
            return subprocess.CompletedProcess(command, result[0], stdout, stderr)
    finally:
        os.close(reader)
        if writer is not None:
            os.close(writer)


class _WindowsJobAPI:
    """Create a process already in a non-inheritable, kill-on-close Job."""

    def __init__(self):
        import ctypes
        from ctypes import wintypes as w

        class BasicLimits(ctypes.Structure):
            _fields_ = [
                ("process_time", ctypes.c_longlong), ("job_time", ctypes.c_longlong),
                ("flags", w.DWORD), ("minimum", ctypes.c_size_t),
                ("maximum", ctypes.c_size_t), ("active", w.DWORD),
                ("affinity", ctypes.c_size_t), ("priority", w.DWORD),
                ("scheduling", w.DWORD),
            ]

        class ExtendedLimits(ctypes.Structure):
            _fields_ = [("basic", BasicLimits), ("io", ctypes.c_ulonglong * 6),
                        ("memory", ctypes.c_size_t * 4)]

        class StartupInfo(ctypes.Structure):
            _fields_ = [
                ("cb", w.DWORD), ("reserved", w.LPWSTR), ("desktop", w.LPWSTR),
                ("title", w.LPWSTR), ("x", w.DWORD), ("y", w.DWORD),
                ("x_size", w.DWORD), ("y_size", w.DWORD), ("x_chars", w.DWORD),
                ("y_chars", w.DWORD), ("fill", w.DWORD), ("flags", w.DWORD),
                ("show", w.WORD), ("reserved_size", w.WORD),
                ("reserved_data", ctypes.c_void_p), ("stdin", w.HANDLE),
                ("stdout", w.HANDLE), ("stderr", w.HANDLE),
            ]

        class StartupInfoEx(ctypes.Structure):
            _fields_ = [("startup", StartupInfo), ("attributes", ctypes.c_void_p)]

        class ProcessInfo(ctypes.Structure):
            _fields_ = [("process", w.HANDLE), ("thread", w.HANDLE),
                        ("pid", w.DWORD), ("tid", w.DWORD)]

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        ptr, size = ctypes.c_void_p, ctypes.c_size_t

        def bind(name, result, *args):
            function = getattr(kernel, name)
            function.argtypes = args
            function.restype = result
            return function

        self.make_job = bind("CreateJobObjectW", w.HANDLE, ptr, w.LPCWSTR)
        self.close = bind("CloseHandle", w.BOOL, w.HANDLE)
        self.configure = bind("SetInformationJobObject", w.BOOL, w.HANDLE, ctypes.c_int, ptr, w.DWORD)
        self.initialize = bind("InitializeProcThreadAttributeList", w.BOOL,
                               ptr, w.DWORD, w.DWORD, ctypes.POINTER(size))
        self.update = bind("UpdateProcThreadAttribute", w.BOOL, ptr, w.DWORD,
                           size, ptr, size, ptr, ptr)
        self.delete = bind("DeleteProcThreadAttributeList", None, ptr)
        self.create = bind("CreateProcessW", w.BOOL, w.LPCWSTR, w.LPWSTR, ptr, ptr,
                           w.BOOL, w.DWORD, ptr, w.LPCWSTR,
                           ctypes.POINTER(StartupInfoEx), ctypes.POINTER(ProcessInfo))
        self.limits_type = ExtendedLimits
        self.startup_type = StartupInfoEx
        self.process_type = ProcessInfo
        self.handle_type = w.HANDLE

    @contextmanager
    def job(self):
        import ctypes

        # NULL security attributes make this unnamed Job handle non-inheritable.
        handle = self.make_job(None, None)
        if not handle:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            limits = self.limits_type()
            limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if not self.configure(handle, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
                raise ctypes.WinError(ctypes.get_last_error())
            yield handle
        finally:
            self.close(handle)

    def launch(self, job, executable, command, cwd, env, std, handles, hide):
        import ctypes

        # CreateProcessW may modify the command line. A custom environment is
        # a double-NUL-terminated Unicode block (also when the mapping is empty).
        for value in (executable, command, cwd):
            if value is not None and "\0" in value:
                raise ValueError("embedded null byte")
        command_line = ctypes.create_unicode_buffer(command)
        environment = None
        if env is not None:
            entries = []
            for key in sorted(env, key=str.upper):
                value = env[key]
                if not key or "=" in key[1:] or "\0" in key or "\0" in value:
                    raise ValueError("invalid Windows environment entry")
                entries.append(f"{key}={value}\0")
            environment = ctypes.create_unicode_buffer("".join(entries) or "\0")

        # The first call reports the required buffer size via ERROR_INSUFFICIENT_BUFFER.
        length = ctypes.c_size_t()
        count = 1 + bool(handles)
        if self.initialize(None, count, 0, ctypes.byref(length)) or (
                ctypes.get_last_error() != 122 or not length.value):
            raise RuntimeError("Cannot size the Windows process attribute list")
        attributes = ctypes.create_string_buffer(length.value)
        if not self.initialize(attributes, count, 0, ctypes.byref(length)):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            jobs = (self.handle_type * 1)(job)
            if not self.update(attributes, 0, 0x0002000D, jobs, ctypes.sizeof(jobs), None, None):
                error = ctypes.get_last_error()
                raise OSError(f"Atomic Windows Job binding requires PROC_THREAD_ATTRIBUTE_JOB_LIST "
                              f"(Windows 10 / Server 2016 or newer): {ctypes.WinError(error)}")
            if handles:
                inherited = (self.handle_type * len(handles))(*handles)
                if not self.update(attributes, 0, 0x00020002, inherited,
                                   ctypes.sizeof(inherited), None, None):
                    raise ctypes.WinError(ctypes.get_last_error())
            startup = self.startup_type()
            startup.startup.cb = ctypes.sizeof(startup)
            startup.attributes = ctypes.addressof(attributes)
            if std is not None:
                startup.startup.flags |= 0x100  # STARTF_USESTDHANDLES
                startup.startup.stdin, startup.startup.stdout, startup.startup.stderr = std
            if hide:
                startup.startup.flags |= 1  # STARTF_USESHOWWINDOW with SW_HIDE
            info = self.process_type()
            # EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT.
            # The Job is assigned by the kernel before the first instruction.
            if not self.create(executable, command_line, None, None, bool(handles),
                               0x00080400, environment, cwd, ctypes.byref(startup), ctypes.byref(info)):
                error = ctypes.WinError(ctypes.get_last_error())
                error.filename = executable or command
                raise error
            return info
        finally:
            self.delete(attributes)


@contextmanager
def _windows_tree(command, options):
    # Reuse CPython's PIPE setup, file conversion, text wrappers and waits.
    # Override only the launch step, locally to this invocation. In particular
    # never patch _winapi.CreateProcess, which is shared by unrelated threads.
    import _winapi

    api = _WindowsJobAPI()
    child = None
    if options.get("startupinfo") is not None or options.get("creationflags", 0):
        raise ValueError("Custom Windows startup attributes or creation flags are unsupported")
    if not options.get("close_fds", True):
        raise ValueError("Windows tool launches require restricted handle inheritance")

    class JobProcess(subprocess.Popen):
        stdin_writer = None
        stdin_error = None

        def _stdin_write(self, data):
            if self.stdin_writer is not None:
                return
            if data is None:
                super()._stdin_write(data)
                return

            # On Windows Popen writes stdin synchronously, even with a timeout.
            # The Job closure unblocks this writer on timeout or cancellation.
            def write():
                try:
                    super(JobProcess, self)._stdin_write(data)
                except Exception as error:
                    self.stdin_error = error
                finally:
                    with suppress(OSError):
                        self.stdin.close()

            self.stdin_writer = Thread(target=write, daemon=True)
            self.stdin_writer.start()

        def _execute_child(self, args, executable, preexec_fn, close_fds, pass_fds,
                           cwd, env, startupinfo, creationflags, shell,
                           p2cread, p2cwrite, c2pread, c2pwrite, errread, errwrite,
                           *unused):
            try:
                if not isinstance(args, str):
                    if isinstance(args, (bytes, os.PathLike)):
                        if shell:
                            raise TypeError("bytes or path-like command is unsupported with shell=True")
                        args = [args]
                    args = subprocess.list2cmdline(args)
                if executable is not None:
                    executable = os.fsdecode(executable)
                if cwd is not None:
                    cwd = os.fsdecode(cwd)
                if shell:
                    comspec = executable or os.environ.get("ComSpec")
                    if not comspec:
                        comspec = os.path.join(os.environ.get("SystemRoot", ""), "System32", "cmd.exe")
                        if not os.path.isabs(comspec):
                            raise FileNotFoundError("Windows command shell not found")
                    if os.path.isabs(comspec):
                        executable = comspec
                    args = f'{comspec} /c "{args}"'
                std = None
                handles = []
                if -1 not in (p2cread, c2pwrite, errwrite):
                    std = tuple(map(int, (p2cread, c2pwrite, errwrite)))
                    handles = self._filter_handle_list(std)
                sys.audit("subprocess.Popen", executable, args, cwd, env)
                info = api.launch(job, executable, args, cwd, env, std, handles, shell)
                self._handle = subprocess.Handle(info.process)
                self.pid = info.pid
                self._child_created = True
                _winapi.CloseHandle(info.thread)
            finally:
                self._close_pipe_fds(p2cread, p2cwrite, c2pread, c2pwrite, errread, errwrite)

    try:
        with api.job() as job:
            child = JobProcess(command, **options)
            yield child
    except subprocess.TimeoutExpired as error:
        if child is not None:
            with suppress(OSError, subprocess.TimeoutExpired):
                error.output, error.stderr = child.communicate(timeout=2)
        raise
    finally:
        if child is not None:
            with suppress(OSError, subprocess.TimeoutExpired):
                child.wait(timeout=3)
            if child.stdin_writer is not None:
                child.stdin_writer.join(timeout=2)
            for stream, reader in (
                (child.stdin, child.stdin_writer),
                (child.stdout, getattr(child, "stdout_thread", None)),
                (child.stderr, getattr(child, "stderr_thread", None)),
            ):
                if stream is not None and (reader is None or not reader.is_alive()):
                    with suppress(OSError):
                        stream.close()
            child._handle.Close()


def run(command, *, timeout, input=None, check=False, capture_output=False, **options):
    stopped = getattr(_worker, "stopped", None)
    if stopped is not None and stopped.is_set():
        raise CancelledError()
    if input is not None:
        if options.get("stdin") is not None:
            raise ValueError("stdin and input arguments may not both be used.")
        options["stdin"] = subprocess.PIPE
    if capture_output:
        if options.get("stdout") is not None or options.get("stderr") is not None:
            raise ValueError("stdout and stderr arguments may not be used with capture_output.")
        options.update(stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if os.name == "nt":
        with _windows_tree(command, options) as child:
            stdout, stderr = _communicate(child, input, timeout)
        if child.stdin_error is not None:
            raise child.stdin_error
        result = subprocess.CompletedProcess(command, child.returncode, stdout, stderr)
    elif os.name == "posix":
        result = _posix_run(command, timeout, input, options)
    else:
        raise RuntimeError("Tool execution requires POSIX supervision or atomic Windows Job binding")
    if check:
        result.check_returncode()
    return result


def check_output(command, *, timeout, **options):
    return run(command, timeout=timeout, stdout=subprocess.PIPE, check=True, **options).stdout


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("This module is a subprocess runner")
    _supervise(int(sys.argv[1]), int(sys.argv[2]))
