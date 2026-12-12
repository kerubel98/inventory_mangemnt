/**
 * Integer minor-unit (santim) Money value object.
 * 1 ETB = 100 santim. Zero binary floating-point arithmetic allowed (INV-3).
 */
export class Money {
  readonly santim: number;

  private constructor(santim: number) {
    if (!Number.isSafeInteger(santim)) {
      throw new Error(`Invalid santim integer: ${santim}`);
    }
    this.santim = santim;
  }

  static fromSantim(santim: number): Money {
    return new Money(santim);
  }

  static fromEtb(etb: number | string): Money {
    const normalized = typeof etb === 'string'
      ? etb.replace(/ETB|Birr|ብር|,|\s+/gi, '')
      : String(etb);
    if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) {
      throw new Error(`Invalid ETB money format: ${etb}`);
    }
    const negative = normalized.startsWith('-');
    const unsigned = negative ? normalized.slice(1) : normalized;
    const [whole, frac = ''] = unsigned.split('.');
    const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
    return new Money(negative ? -cents : cents);
  }

  static zero(): Money {
    return new Money(0);
  }

  add(other: Money): Money {
    return new Money(this.santim + other.santim);
  }

  subtract(other: Money): Money {
    return new Money(this.santim - other.santim);
  }

  multiplyQty(qty: number): Money {
    return new Money(Math.round(this.santim * qty));
  }

  applyBps(bps: number): Money {
    return new Money(Math.round((this.santim * bps) / 10000));
  }

  abs(): Money {
    return new Money(Math.abs(this.santim));
  }

  get isZero(): boolean {
    return this.santim === 0;
  }

  get isPositive(): boolean {
    return this.santim > 0;
  }

  toEtbString(): string {
    const sign = this.santim < 0 ? '-' : '';
    const abs = Math.abs(this.santim);
    const whole = Math.floor(abs / 100);
    const frac = String(abs % 100).padStart(2, '0');
    return `${sign}${whole.toLocaleString('en-US')}.${frac}`;
  }
}
