// Checking the current value also respects changes made by event handlers.
export function update<T, K extends keyof T>(target: T, key: K, value: T[K]) {
  if (target[key] !== value) target[key] = value;
}

export function attribute(target: HTMLElement, name: string, value: string) {
  if (target.getAttribute(name) !== value) target.setAttribute(name, value);
}

export function toggleClass(
  target: HTMLElement,
  name: string,
  enabled: boolean,
) {
  if (target.classList.contains(name) !== enabled)
    target.classList.toggle(name, enabled);
}
