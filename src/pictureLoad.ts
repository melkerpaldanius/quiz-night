// A large room can take time to download. Only time out a request that has
// stopped making progress, then try one fresh request for that photo.
function download(src: string, signal: AbortSignal): Promise<string> {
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
      const image = new Image();
      image.src = String(reader.result);
      image
        .decode()
        .then(() => resolve(image.src), reject)
        .finally(cleanup);
    };
    request.send();
  });
}
export async function loadPhoto(src: string, signal: AbortSignal) {
  try {
    return await download(src, signal);
  } catch {
    signal.throwIfAborted();
    return download(src + "?retry=1", signal);
  }
}
