import QRCode from "qrcode";
export const qr = (url: string) => QRCode.toDataURL(url, { width: 480 });
