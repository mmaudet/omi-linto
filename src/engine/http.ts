/** A field of a multipart form: a text, or one of the app's files, by its name in the files port. */
export type FormField =
  | { readonly name: string; readonly value: string }
  | { readonly name: string; readonly file: string; readonly fileName: string; readonly type: string };

export interface HttpRequest {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The body, sent as multipart/form-data with its fields in this order. */
  readonly form?: readonly FormField[];
  /** Aborts the request, which then rejects. */
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}

/**
 * The HTTP port. Resolves with the server's answer, whatever its status, and rejects when no answer comes, such as
 * without network. The adapters log nothing: headers carry credentials.
 */
export interface Http {
  send(request: HttpRequest): Promise<HttpResponse>;
}
