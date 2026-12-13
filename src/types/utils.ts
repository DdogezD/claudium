/**
 * Recursively marks every property of T as readonly. Used for state that is
 * passed read-only across component boundaries so accidental mutation is a
 * type error.
 */
export type DeepImmutable<T> = T extends
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  ? T
  : T extends (...args: never[]) => unknown
    ? T
    : T extends ReadonlyArray<infer U>
      ? ReadonlyArray<DeepImmutable<U>>
      : T extends ReadonlyMap<infer K, infer V>
        ? ReadonlyMap<DeepImmutable<K>, DeepImmutable<V>>
        : T extends ReadonlySet<infer U>
          ? ReadonlySet<DeepImmutable<U>>
          : { readonly [K in keyof T]: DeepImmutable<T[K]> }

/**
 * Union of every ordered selection of distinct members of T. A literal union
 * like 'a' | 'b' | 'c' becomes 'a' | 'b' | 'c' | 'ab' | 'ac' | ... | 'cba'.
 * Used to exhaustively type command-argument permutations.
 */
export type Permutations<T extends string, U extends string = T> = [T] extends [
  never,
]
  ? never
  : T extends unknown
    ? T | `${T}${Permutations<Exclude<U, T>>}`
    : never
