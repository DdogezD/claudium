export type Option<T = string> = {
  label: string
  value: T
  description?: string
  dimDescription?: boolean
  disabled?: boolean
}
