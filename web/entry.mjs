// Browser entry: exposes the core and a QR helper to the page.
import * as core from "../src/core.mjs";
import qrcode from "qrcode-generator";
window.ZPV = core;
window.ZPV_QR = (text) => { const qr = qrcode(0, "L"); qr.addData(text); qr.make(); return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); };
