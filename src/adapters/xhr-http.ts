import type { Files, FormField, Http } from '@/engine';

/**
 * A file as React Native's FormData takes it, by its URI: React Native streams it from the phone's storage
 * (RequestBodyUtil on Android), so that the audio never sits whole in JavaScript's memory. The DOM's FormData type,
 * which TypeScript sees here, lacks this form.
 */
function fileAt(uri: string, name: string, type: string): Blob {
  return { uri, name, type } as unknown as Blob;
}

function formDataOf(form: readonly FormField[], files: Files): FormData {
  const body = new FormData();
  for (const field of form) {
    if ('value' in field) body.append(field.name, field.value);
    else body.append(field.name, fileAt(files.uri(field.file), field.fileName, field.type));
  }
  return body;
}

/**
 * The HTTP port on the phone: React Native's XMLHttpRequest. Not fetch: Expo replaces React Native's fetch with its
 * own (expo/fetch), which reads a form whole into memory and refuses a file given by its URI.
 */
export function createXhrHttp(files: Files): Http {
  return {
    send({ method, url, headers, form, signal }) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('The request was aborted'));
          return;
        }
        const request = new XMLHttpRequest();
        const abort = () => request.abort();
        request.onload = () => resolve({ status: request.status, body: request.responseText });
        request.onerror = () => reject(new Error('No answer came'));
        request.ontimeout = () => reject(new Error('No answer came in time'));
        request.onabort = () => reject(new Error('The request was aborted'));
        request.onloadend = () => signal?.removeEventListener('abort', abort);
        request.open(method, url);
        for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
        signal?.addEventListener('abort', abort);
        request.send(form ? formDataOf(form, files) : null);
      });
    },
  };
}
