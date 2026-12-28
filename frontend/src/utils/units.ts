export const MM_PER_INCH = 25.4

/** Printheads have 6, 8, 12 or 24 dots per mm; "300 dpi" is really 12 dots/mm (304.8 dpi). */
export function dotsPerMm(dpi: number): number {
  return Math.max(1, Math.round(dpi / MM_PER_INCH))
}

export function mmToDots(mm: number, dpi: number): number {
  return Math.round(mm * dotsPerMm(dpi))
}

export function dotsToMm(dots: number, dpi: number, decimals = 1): number {
  const factor = 10 ** decimals
  return Math.round((dots / dotsPerMm(dpi)) * factor) / factor
}

/** Inches per second (the unit of ^PR) to millimetres per second. */
export function ipsToMmPerSecond(ips: number): number {
  return Math.round(ips * MM_PER_INCH)
}

export type FontUnit = 'mm' | 'pt' | 'dots'

const MM_PER_POINT = MM_PER_INCH / 72

/** Dots in one unit of a font size. */
export function dotsPerUnit(unit: FontUnit, dpi: number): number {
  if (unit === 'dots') return 1
  return dotsPerMm(dpi) * (unit === 'pt' ? MM_PER_POINT : 1)
}

/** A font size for display, precise enough to convert back to the same dots at any density. */
export function dotsToUnit(dots: number, unit: FontUnit, dpi: number): number {
  return Number((dots / dotsPerUnit(unit, dpi)).toFixed(unit === 'mm' ? 2 : 1))
}

export function unitToDots(value: number, unit: FontUnit, dpi: number): number {
  return Math.round(value * dotsPerUnit(unit, dpi))
}
