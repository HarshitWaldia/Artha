declare module "node:test" {
  export function test(
    name: string,
    fn: () => void | Promise<void>
  ): void;
  export default test;
}

declare module "node:assert/strict" {
  const assert: {
    ok(value: unknown, message?: string): void;
    equal<T>(actual: unknown, expected: T, message?: string): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string): void;
    throws(
      block: () => unknown,
      error?: RegExp | ((err: unknown) => boolean)
    ): void;
    rejects(
      block: Promise<unknown> | (() => Promise<unknown>),
      error?: RegExp | ((err: unknown) => boolean)
    ): Promise<void>;
  };
  export = assert;
}
