declare module "node:test" {
  export function test(
    name: string,
    fn: () => void | Promise<void>
  ): void;
  export default test;
}

declare module "node:assert/strict" {
  const assert: {
    equal<T>(actual: unknown, expected: T, message?: string): void;
    rejects(
      block: Promise<unknown> | (() => Promise<unknown>),
      error?: RegExp | ((err: unknown) => boolean)
    ): Promise<void>;
  };
  export = assert;
}
