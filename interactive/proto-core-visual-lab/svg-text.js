export const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const text = (x, y, value, size = 14, color = "#294352", attrs = "") =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" dominant-baseline="middle" ${attrs}>${escape(value)}</text>`;
