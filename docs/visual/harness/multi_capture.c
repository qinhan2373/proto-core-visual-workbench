/* Read-only Icarus VPI probe for the multi-cycle program testbench. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <vpi_user.h>

typedef struct {
    vpiHandle handle;
    char *previous;
} Signal;

static Signal *signals;
static int count, cycles, limit;
static FILE *output;
static vpiHandle clk, write_enable, write_addr, write_data;
static s_vpi_time now = {.type = vpiSimTime};

static char *read_string(vpiHandle handle, int format) {
    s_vpi_value value = {.format = format};
    vpi_get_value(handle, &value);
    return value.value.str;
}

static int high(vpiHandle handle) {
    s_vpi_value value = {.format = vpiScalarVal};
    vpi_get_value(handle, &value);
    return value.value.scalar == vpi1;
}

static PLI_INT32 snapshot(p_cb_data cb) {
    (void)cb;
    fprintf(output, "@ %d\n", cycles++);
    for (int i = 0; i < count; ++i) {
        char *bits = read_string(signals[i].handle, vpiBinStrVal);
        if (strcmp(signals[i].previous, bits)) {
            strcpy(signals[i].previous, bits);
            fprintf(output, "%d %s\n", i, bits);
        }
    }
    if (cycles == limit) {
        vpi_printf("VIS_CAPTURE_LIMIT\n");
        vpi_control(vpiFinish, 0);
    }
    return 0;
}

static PLI_INT32 clock_changed(p_cb_data cb) {
    (void)cb;
    if (!high(clk)) return 0;
    /* The Regfile samples these inputs before its nonblocking register update. */
    if (high(write_enable)) {
        char *addr = read_string(write_addr, vpiBinStrVal);
        if (strspn(addr, "01") == strlen(addr) && strtol(addr, NULL, 2) != 0) {
            fprintf(output, "W %d %ld ", cycles, strtol(addr, NULL, 2));
            fprintf(output, "%s\n", read_string(write_data, vpiBinStrVal));
        }
    }
    s_cb_data settled = {.reason = cbReadOnlySynch, .cb_rtn = snapshot, .time = &now};
    vpi_register_cb(&settled);
    return 0;
}

static PLI_INT32 start(p_cb_data cb) {
    (void)cb;
    FILE *manifest = fopen("capture.list", "r");
    output = fopen("capture.delta", "w");
    if (!manifest || !output || fscanf(manifest, "%d%d", &count, &limit) != 2)
        goto fail;
    signals = calloc(count, sizeof(*signals));
    if (!signals) goto fail;
    for (int i = 0; i < count; ++i) {
        char path[512];
        int width;
        if (fscanf(manifest, "%511s%d", path, &width) != 2) goto fail;
        vpiHandle handle = vpi_handle_by_name(path, NULL);
        if (!handle || vpi_get(vpiSize, handle) != width) {
            vpi_printf("VPI signal missing or width mismatch: %s (%d bits)\n", path, width);
            goto fail;
        }
        signals[i].handle = handle;
        signals[i].previous = calloc(width + 1, 1);
        if (!signals[i].previous) goto fail;
    }
    clk = vpi_handle_by_name("riscv_tests_ext_tb.clk", NULL);
    write_enable = vpi_handle_by_name("riscv_tests_ext_tb.dut.u_core.u_regfile.rd_wen", NULL);
    write_addr = vpi_handle_by_name("riscv_tests_ext_tb.dut.u_core.u_regfile.rd_addr", NULL);
    write_data = vpi_handle_by_name("riscv_tests_ext_tb.dut.u_core.u_regfile.rd_data", NULL);
    if (!clk || !write_enable || !write_addr || !write_data) goto fail;
    fclose(manifest);
    s_cb_data edge = {.reason = cbValueChange, .cb_rtn = clock_changed, .obj = clk};
    vpi_register_cb(&edge);
    return 0;
fail:
    vpi_printf("VIS_CAPTURE_ERROR: cannot initialize capture\n");
    vpi_control(vpiFinish, 1);
    return 0;
}

static PLI_INT32 finish(p_cb_data cb) {
    (void)cb;
    if (output) fclose(output);
    if (signals) {
        for (int i = 0; i < count; ++i) free(signals[i].previous);
        free(signals);
    }
    return 0;
}

static void register_monitor(void) {
    s_cb_data begin = {.reason = cbStartOfSimulation, .cb_rtn = start};
    s_cb_data end = {.reason = cbEndOfSimulation, .cb_rtn = finish};
    vpi_register_cb(&begin);
    vpi_register_cb(&end);
}

void (*vlog_startup_routines[])(void) = {register_monitor, NULL};
