/**
 * Print a slip on the 80 mm till roll without feeding out blank paper.
 *
 * `size: 80mm auto` is not understood by every Chrome / printer-driver pair.
 * When it is dropped the page falls back to the driver's own paper size, which
 * on a thermal printer is a roll thousands of mm long, so the printer feeds
 * half a metre of blank paper around a small slip. The height is therefore
 * measured and written as a real number.
 *
 * The slip is hidden on screen, so it is measured while briefly shown
 * off-screen at its printed width (80 mm wide, 4 mm padding) and print font.
 */
export function printRoll(targetId: string, widthMm = 80) {
  const el = document.getElementById(targetId);
  if (!el) { window.print(); return; }

  const saved = el.getAttribute("style");
  el.style.cssText += ";display:block;position:absolute;left:-9999px;top:0;visibility:hidden;" +
    "box-sizing:border-box;padding:4mm;font-weight:600;" +
    `width:${widthMm}mm;` +
    "font-family:var(--font-mm),Pyidaungsu,'Myanmar Text','Noto Sans Myanmar',Arial,sans-serif;";
  const px = el.getBoundingClientRect().height;
  if (saved === null) el.removeAttribute("style"); else el.setAttribute("style", saved);

  const PX_PER_MM = 96 / 25.4;
  // A little slack for line breaks that settle differently on paper: a slip
  // cut a line short is worse than a few spare millimetres of roll.
  const heightMm = Math.max(30, Math.ceil((px / PX_PER_MM) * 1.05) + 5);

  const style = document.createElement("style");
  style.setAttribute("data-print-roll", "");
  style.textContent = `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`;
  document.head.appendChild(style);

  const clean = () => { style.remove(); window.removeEventListener("afterprint", clean); };
  window.addEventListener("afterprint", clean);
  window.print();
  setTimeout(clean, 20000);
}
