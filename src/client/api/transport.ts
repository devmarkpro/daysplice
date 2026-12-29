export interface TransportRequest {
  readonly method: "GET";
  readonly path: string;
  readonly signal?: AbortSignal;
}

export interface TransportResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface ClientTransport {
  request(request: TransportRequest): Promise<TransportResponse>;
}
