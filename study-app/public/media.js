import { SYSTEM, SHAPE, prompt, clean } from './prompt.js';
import { api } from './store.js';

export async function shrink(file, max = 1600) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!img) throw new Error('الملف ده مش صورة نقدر نفتحها.');
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, 0, 0, c.width, c.height);
  for (const q of [.8, .65, .5]) {
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (b.size < 1.4e6) return b;
  }
  return shrink(file, max * .7);
}

const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });

// Returns {ok:true,title,summary,terms,questions} or {ok:false,problem}.
export async function study(server, { mode, subject, count, text, blobs }) {
  try {
    if (server) return await api('ai', { mode, subject, count, text, images: await Promise.all(blobs.map(b64)) });
    const sample = window.claude?.use && await window.claude.use('sample');
    if (!sample) return { ok: false, problem: 'التلخيص محتاج السيرفر يكون متوصل.' };
    if (blobs.length && !(await sample.limits()).images) return { ok: false, problem: 'المعاينة هنا ما بتقراش صور. اكتب نص الدرس بدلها.' };
    return clean(await sample.json([SYSTEM, prompt({ mode, subject, count, text }), SHAPE].join('\n\n'), { images: blobs }));
  } catch (e) {
    if (e?.code === 'not_granted') return { ok: false, problem: 'لازم توافق على استخدام Claude عشان المعاينة تلخص.' };
    if (e?.code === 'rate_limited') return { ok: false, problem: 'طلبات كتير ورا بعض. جرب بعد دقيقة.' };
    return { ok: false, problem: (e?.status && e.message) || 'ما وصلناش للخدمة. اتأكد من النت وجرب تاني.' };
  }
}

export async function recorder(onEnd) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 24000 });
  const parts = [];
  rec.ondataavailable = e => parts.push(e.data);
  rec.onstop = () => { clearTimeout(t); stream.getTracks().forEach(x => x.stop()); onEnd(new Blob(parts, { type: type.split(';')[0] })); };
  rec.start();
  const t = setTimeout(() => rec.state === 'recording' && rec.stop(), 180000);
  return () => rec.state === 'recording' && rec.stop();
}
