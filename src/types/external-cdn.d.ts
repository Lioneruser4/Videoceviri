declare module 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.1.2' {
  export const env: {
    allowLocalModels: boolean;
    useBrowserCache: boolean;
  };
  export function pipeline(
    task: string,
    model: string,
    options?: Record<string, unknown>
  ): Promise<
    (
      audio: Float32Array,
      options: Record<string, unknown>
    ) => Promise<{
      text?: string;
      chunks?: Array<{ text: string; timestamp: [number, number | null] }>;
    }>
  >;
}

declare module 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2' {
  export const env: {
    allowLocalModels: boolean;
    useBrowserCache: boolean;
  };
  export function pipeline(
    task: string,
    model: string,
    options?: Record<string, unknown>
  ): Promise<
    (
      audio: Float32Array,
      options: Record<string, unknown>
    ) => Promise<{
      text?: string;
      chunks?: Array<{ text: string; timestamp: [number, number | null] }>;
    }>
  >;
}
