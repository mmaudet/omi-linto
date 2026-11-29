import type { Files, Http } from '@/engine';

/**
 * A file as React Native's FormData takes it, by its URI: React Native streams it from the phone's storage
 * (RequestBodyUtil on Android), so that the audio never sits whole in JavaScript's memory. The DOM's FormData type,
 * which TypeScript sees here, lacks this form.
 */
function fileAt(uri: string, name: string, type: string): Blob {
  return { uri, name, type } as unknown as Blob;
}

/** The HTTP port on the phone: React Native's fetch. */
export function createFetchHttp(files: Files): Http {
  return {
    async send({ method, url, headers, form, signal }) {
      let body: FormData | undefined;
      if (form) {
        body = new FormData();
        for (const field of form) {
          if ('value' in field) body.append(field.name, field.value);
          else body.append(field.name, fileAt(files.uri(field.file), field.fileName, field.type));
        }
      }
      const response = await fetch(url, { method, headers, body, signal });
      return { status: response.status, body: await response.text() };
    },
  };
}
