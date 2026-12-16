const crypto = require("node:crypto");
const { httpError } = require("./http");

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const ALLOWED_GENDERS = ["Female", "Male", "Other / Not known"];

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function normalizePhone(value) {
  return typeof value === "string" ? value.trim().replace(/[\s()-]/g, "") : "";
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function validPhone(value) {
  return /^\+[1-9]\d{7,14}$/.test(value);
}

function safeEqual(left, right) {
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validDateTime(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/.test(trimmed)) {
    return false;
  }
  const date = new Date(trimmed);
  return !Number.isNaN(date.getTime());
}

function text(value, field, maxLength, required = false) {
  if (typeof value !== "string") {
    if (required) throw httpError(400, `${field} is required.`);
    return "";
  }
  const result = value.trim();
  if (required && !result) throw httpError(400, `${field} is required.`);
  if (result.length > maxLength) throw httpError(400, `${field} is too long.`);
  return result;
}

function boundedInteger(value, field, minimum, maximum, required = false) {
  if (value === "" || value === null || value === undefined) {
    if (required) throw httpError(400, `${field} is required.`);
    return null;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw httpError(400, `${field} must be a whole number between ${minimum} and ${maximum}.`);
  }
  return number;
}

function validateGender(value) {
  const gender = text(value, "Gender", 40);
  if (gender && !ALLOWED_GENDERS.includes(gender)) {
    throw httpError(400, "Choose a valid gender option.");
  }
  return gender;
}

function validatePhoto(value, { required = true } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw httpError(400, "A recent photograph is required.");
    return "";
  }
  if (typeof value !== "string") throw httpError(400, "A recent photograph is required.");
  const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw httpError(400, "Use a JPEG, PNG, or WebP photograph.");
  const photoBytes = Buffer.from(match[2], "base64");
  if (photoBytes.length === 0 || photoBytes.length > MAX_PHOTO_BYTES) {
    throw httpError(400, "Choose an image smaller than 2 MB.");
  }
  const validSignature = match[1] === "png"
    ? photoBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : match[1] === "jpeg"
      ? photoBytes[0] === 255 && photoBytes[1] === 216 && photoBytes[2] === 255
      : photoBytes.toString("ascii", 0, 4) === "RIFF" && photoBytes.toString("ascii", 8, 12) === "WEBP";
  if (!validSignature) throw httpError(400, "The selected file is not a valid image of the specified type.");
  return value;
}

module.exports = {
  ALLOWED_GENDERS,
  MAX_PHOTO_BYTES,
  boundedInteger,
  normalizeEmail,
  normalizePhone,
  safeEqual,
  text,
  validDate,
  validDateTime,
  validEmail,
  validPhone,
  validateGender,
  validatePhoto
};
