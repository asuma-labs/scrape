import { ValidationError } from "../core/errors.js";

export function isPlainObject(value) {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function assertString(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ValidationError(`${name} must be a non-empty string`);
  }
  return value.trim();
}

export function assertBoolean(value, name) {
  if (typeof value !== "boolean") throw new ValidationError(`${name} must be a boolean`);
  return value;
}

export function assertInteger(value, name, { min = -Infinity, max = Infinity } = {}) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function assertNumber(value, name, { min = -Infinity, max = Infinity } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new ValidationError(`${name} must be a number between ${min} and ${max}`);
  }
  return value;
}

export function assertOneOf(value, name, allowed) {
  if (!allowed.includes(value)) {
    throw new ValidationError(`${name} must be one of: ${allowed.join(", ")}`);
  }
  return value;
}

export function assertPlainObject(value, name) {
  if (!isPlainObject(value)) throw new ValidationError(`${name} must be a plain object`);
  return value;
}
