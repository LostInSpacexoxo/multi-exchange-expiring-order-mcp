import { Decimal } from "decimal.js";
import { z } from "zod";

export const venues = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export const venueSchema = z.enum(venues);
export type Venue = z.infer<typeof venueSchema>;
export const symbolSchema = z
  .string()
  .regex(/^[A-Z0-9]{1,20}\/(USD|USDC|USDT)$/);
export const Money = Decimal.clone({ precision: 80 });
const amount = z
  .string()
  .regex(/^(0|[1-9]\d{0,17})(\.\d{1,18})?$/)
  .refine((v) => Number(v) > 0);
export const orderSchema = z.strictObject({
  venue: venueSchema,
  symbol: symbolSchema,
  side: z.enum(["buy", "sell"]),
  price: amount,
  quantity: amount,
  lifetimeSeconds: z.number().int().min(1).max(31536000),
  postOnly: z.boolean().default(true),
});
export type Order = z.input<typeof orderSchema>;
export type Plan = z.output<typeof orderSchema> & { notional: string };
export class OrderError extends Error {}
export function check(
  condition: unknown,
  message = "Unexpected venue response",
): asserts condition {
  if (!condition) throw new OrderError(message);
}
export function preview(input: Order): Plan {
  const parsed = orderSchema.safeParse(input);
  check(parsed.success, "Invalid order parameters");
  const order = parsed.data;
  const notional = new Money(order.price).times(order.quantity);
  check(notional.lte(100), "Order exceeds $100");
  return {
    ...order,
    price: new Money(order.price).toFixed(),
    quantity: new Money(order.quantity).toFixed(),
    notional: notional.toFixed(),
  };
}

export interface Rules {
  priceStep: string;
  quantityStep: string;
  minQuantity?: string;
  minNotional?: string;
  maxQuantity?: string;
  postOnlyRequired?: boolean;
  tradable: boolean;
  assetId?: number;
}
export function validateRules(plan: Plan, rules: Rules) {
  check(
    rules.tradable && (!rules.postOnlyRequired || plan.postOnly),
    "Market unavailable for this order",
  );
  const price = new Money(plan.price),
    quantity = new Money(plan.quantity);
  check(
    price.mod(rules.priceStep).isZero() &&
      quantity.mod(rules.quantityStep).isZero(),
    "Invalid price or size increment",
  );
  if (plan.venue === "hyperliquid")
    check(price.isInteger() || price.sd() <= 5, "Invalid price precision");
  if (rules.minQuantity)
    check(quantity.gte(rules.minQuantity), "Below minimum size");
  if (rules.maxQuantity && new Money(rules.maxQuantity).gt(0))
    check(quantity.lte(rules.maxQuantity), "Above maximum size");
  if (rules.minNotional)
    check(
      new Money(plan.notional).gte(rules.minNotional),
      "Below minimum notional",
    );
}
