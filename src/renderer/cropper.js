const api = window.athenAPI;

const bgImg = document.getElementById('bgImg');
const dimLayer = document.getElementById('dimLayer');
const selBox = document.getElementById('selBox');
const sizeBadge = document.getElementById('sizeBadge');

let startX = 0;
let startY = 0;
let dragging = false;
let naturalImg = null;

api.onCropperInit(({ dataUrl }) => {
  bgImg.src = dataUrl;
  const img = new Image();
  img.onload = () => {
    naturalImg = img;
  };
  img.src = dataUrl;
});

function getRect(x1, y1, x2, y2) {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    api.cancelCropper();
  }
});

window.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  dragging = true;
  startX = e.clientX;
  startY = e.clientY;
  dimLayer.style.display = 'none';
  selBox.style.display = 'block';
  sizeBadge.style.display = 'block';
  selBox.style.left = `${startX}px`;
  selBox.style.top = `${startY}px`;
  selBox.style.width = '0px';
  selBox.style.height = '0px';
});

window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const r = getRect(startX, startY, e.clientX, e.clientY);
  selBox.style.left = `${r.x}px`;
  selBox.style.top = `${r.y}px`;
  selBox.style.width = `${r.w}px`;
  selBox.style.height = `${r.h}px`;

  sizeBadge.textContent = `${Math.round(r.w)} × ${Math.round(r.h)} px`;
  sizeBadge.style.left = `${Math.min(window.innerWidth - 110, r.x + r.w + 8)}px`;
  sizeBadge.style.top = `${Math.max(8, r.y)}px`;
});

window.addEventListener('mouseup', (e) => {
  if (!dragging) return;
  dragging = false;
  const r = getRect(startX, startY, e.clientX, e.clientY);
  if (r.w < 18 || r.h < 18 || !naturalImg) {
    api.cancelCropper();
    return;
  }

  const scaleX = naturalImg.naturalWidth / window.innerWidth;
  const scaleY = naturalImg.naturalHeight / window.innerHeight;
  const sx = Math.round(r.x * scaleX);
  const sy = Math.round(r.y * scaleY);
  const sw = Math.max(1, Math.round(r.w * scaleX));
  const sh = Math.max(1, Math.round(r.h * scaleY));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(naturalImg, sx, sy, sw, sh, 0, 0, sw, sh);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  api.submitCropperResult({
    base64,
    dataUrl,
    screenName: `Crop ${Math.round(r.w)}×${Math.round(r.h)}`,
  });
});
