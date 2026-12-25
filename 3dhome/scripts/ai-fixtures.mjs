/** Entirely synthetic plan, shared by geometry, gateway, PDF and browser checks. */
export function recognitionFixture(width = 600, height = 400) {
  const sx = width / 600, sy = height / 400;
  return { version: 1, imageWidth: width, imageHeight: height,
    walls: [['north', 50, 50, 550, 50], ['east', 550, 50, 550, 350], ['south', 550, 350, 50, 350], ['west', 50, 350, 50, 50]].map(([id, x1, y1, x2, y2]) => ({ id, name: id, x1: x1 * sx, y1: y1 * sy, x2: x2 * sx, y2: y2 * sy })),
    openings: [{ id: 'door-1', type: 'door', wallId: 'north', x: 300 * sx, y: 50 * sy, width: 50 * sx },
      { id: 'window-1', type: 'window', wallId: 'east', x: 550 * sx, y: 220 * sy, width: 70 * sy }],
    rooms: [{ id: 'room-1', name: '测试客厅', x: 300 * sx, y: 200 * sy }],
    furniture: [{ id: 'furn-1', type: 'sofa', name: '沙发', x: 180 * sx, y: 250 * sy, width: 100 * sx, depth: 50 * sy, rotation: 0 }],
    dimensions: [{ id: 'dimension-1', x1: 50 * sx, y1: 50 * sy, x2: 550 * sx, y2: 50 * sy, lengthMeters: 10 }], warnings: [] };
}

export function calibrationFixture(width = 600, height = 400) {
  return { a: { x: width / 12, y: height / 8 }, b: { x: width * 11 / 12, y: height / 8 }, metres: 10, confirmed: true };
}

/** Small vector PDF with two different pages; generated only in memory/test temp. */
export function floorPlanPdf() {
  const streams = [
    '1 1 1 rg 0 0 600 400 re f 0 0 0 RG 6 w 50 50 500 300 re S ' +
    '275 345 50 10 re f 545 145 10 70 re f 1.5 w 275 350 m 275 300 l S 325 350 m 325 322.386 302.614 300 275 300 c S ' +
    '548 145 4 70 re S 550 145 m 550 215 l S 130 125 100 50 re S 137 133 86 34 re S 180 133 m 180 167 l S ' +
    '0 0 0 rg 137 168 86 4 re f BT /F1 18 Tf 260 375 Td (10.00 m) Tj ET BT /F1 18 Tf 275 200 Td (Living) Tj ET',
    '1 1 1 rg 0 0 600 400 re f 0 0 0 RG 4 w 50 50 m 550 50 l 550 300 l 400 350 l 50 350 l h S BT /F1 18 Tf 230 375 Td (Second floor) Tj ET'
  ];
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${streams[0].length} >>\nstream\n${streams[0]}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    `<< /Length ${streams[1].length} >>\nstream\n${streams[1]}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let text = '%PDF-1.4\n', offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(text)); text += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(text);
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(text);
}
