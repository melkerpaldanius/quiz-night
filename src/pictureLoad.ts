// A large room can take time to download. Only time out a request that has
// stopped making progress, then try one fresh request for that photo.
type Check = (data: string) => Promise<unknown>;
function download(
  src: string,
  signal: AbortSignal,
  check: Check,
): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const reader = new FileReader();
    const abort = () => {
      cleanup();
      request.abort();
      reader.abort();
      reject(Error("Picture cancelled"));
    };
    let timer = window.setTimeout(abort, 6000);
    function progress() {
      clearTimeout(timer);
      timer = window.setTimeout(abort, 6000);
    }
    function cleanup() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    signal.addEventListener("abort", abort, { once: true });
    request.open("GET", src);
    request.responseType = "blob";
    request.onprogress = progress;
    request.onload = () => {
      if (request.status !== 200) {
        cleanup();
        reject(Error("Photo unavailable"));
        return;
      }
      progress();
      reader.readAsDataURL(request.response);
    };
    request.onerror = reader.onerror = () => {
      cleanup();
      reject(Error("Photo download failed"));
    };
    reader.onload = () => {
      const data = String(reader.result);
      check(data)
        .then(() => resolve(data), reject)
        .finally(cleanup);
    };
    request.send();
  });
}
async function load(src: string, signal: AbortSignal, check: Check) {
  try {
    return await download(src, signal, check);
  } catch {
    signal.throwIfAborted();
    return download(src + "?retry=1", signal, check);
  }
}
export const loadPhoto = (src: string, signal: AbortSignal) =>
  load(src, signal, (data) => {
    const image = new Image();
    image.src = data;
    return image.decode();
  });
// Only playing it tells whether it is a sound.
export const loadSound = (src: string, signal: AbortSignal) =>
  load(src, signal, async () => {});
