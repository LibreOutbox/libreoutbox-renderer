import type { Partials, RenderItem, TemplateParts } from "../../src/shared/protocol.ts";

/**
 * A typical transactional email (order shipped): a layout partial with a footer, a loop over order
 * lines, conditionals, formatted numbers and dates, and about 6 KB of rendered HTML. Used by the
 * integration tests and the benchmark.
 */
export const TYPICAL_EMAIL: { template: TemplateParts; partials: Partials } = {
  template: {
    subject: "Your order #{{order.number}} has shipped, {{contact.firstName}}",
    preheader: "{{order.lines.length}} items are on their way to {{order.shipping.city}}",
    html: `{{#> layout title="Order shipped"}}
<h1 style="font-size:22px;margin:0 0 16px">Good news, {{default contact.firstName "there"}}!</h1>
<p>Your order <strong>#{{order.number}}</strong> from {{formatDate order.placedAt dateStyle="long" locale=contact.locale}} is on its way.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
  {{#each order.lines as |line|}}
  <tr>
    <td style="padding:8px 0;border-bottom:1px solid #eee"><a href="{{line.url}}">{{line.name}}</a>{{#if line.giftWrap}} (gift wrapped){{/if}}</td>
    <td style="padding:8px 0;border-bottom:1px solid #eee" align="right">{{line.quantity}} x {{formatNumber line.price style="currency" currency=../order.currency locale=../contact.locale}}</td>
  </tr>
  {{/each}}
  <tr><td><strong>Total</strong></td><td align="right"><strong>{{formatNumber order.total style="currency" currency=order.currency locale=contact.locale}}</strong></td></tr>
</table>
{{#if (and order.tracking (not order.pickup))}}
<p><a href="{{order.tracking.url}}" style="background:#2563eb;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">Track your parcel</a></p>
{{else}}
<p>We will email you when your parcel can be collected.</p>
{{/if}}
<p>Shipping to {{order.shipping.name}}, {{order.shipping.street}}, {{order.shipping.zip}} {{uppercase order.shipping.city}}.</p>
{{/layout}}`,
    text: `Good news, {{default contact.firstName "there"}}!

Your order #{{order.number}} is on its way.
{{#each order.lines}}
- {{quantity}} x {{name}}: {{formatNumber price style="currency" currency=../order.currency}}
{{/each}}
Total: {{formatNumber order.total style="currency" currency=order.currency}}
{{#if order.tracking}}Track: {{order.tracking.url}}{{/if}}

{{> footer-text}}`,
  },
  partials: {
    layout: `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>{{title}}</title>
<style>body{margin:0;background:#f4f4f5;font-family:Arial,sans-serif}.card{background:#fff;max-width:600px;margin:0 auto;padding:32px}</style>
<!--[if mso]><style>table{border-collapse:collapse}</style><![endif]-->
</head><body>
<div class="card">
<img src="https://cdn.example.com/logo.png" width="120" alt="Example Shop">
{{> @partial-block}}
{{> footer}}
</div></body></html>`,
    footer: `<hr style="border:none;border-top:1px solid #eee;margin:24px 0">
<p style="font-size:12px;color:#71717a">Example Shop GmbH, Hauptstr. 1, 10115 Berlin.
<a href="{{unsubscribeUrl}}">Unsubscribe</a> | <a href="mailto:help@example.com">Help</a></p>`,
    "footer-text": "Example Shop GmbH, Hauptstr. 1, 10115 Berlin. Unsubscribe: {{unsubscribeUrl}}",
  },
};

export function typicalItems(count: number): RenderItem[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `msg-${index}`,
    data: {
      contact: { firstName: `Ada ${index}`, locale: index % 2 === 0 ? "en-US" : "de-DE" },
      unsubscribeUrl: `https://example.com/u/${index}`,
      order: {
        number: 10_000 + index,
        placedAt: "2026-11-27T09:30:00Z",
        currency: "EUR",
        total: 129.9,
        pickup: false,
        tracking: { url: `https://track.example.com/${index}` },
        shipping: {
          name: "Ada Lovelace",
          street: "Hauptstr. 1",
          zip: "10115",
          city: "Berlin",
        },
        lines: [
          {
            name: "Notebook <script>",
            url: "https://shop.example.com/p/1",
            quantity: 2,
            price: 9.95,
            giftWrap: true,
          },
          {
            name: "Fountain pen",
            url: "https://shop.example.com/p/2",
            quantity: 1,
            price: 89,
            giftWrap: false,
          },
          { name: "Ink", url: "javascript:alert(1)", quantity: 3, price: 7, giftWrap: false },
        ],
      },
    },
  }));
}
