import type { InventoryAlertStatus } from "@prisma/client";
import type { InventoryAlert } from "@/lib/inventory/inventory";
import { CAFE_TIMEZONE } from "@/lib/reports/reporting-calendar";

export type DailySupplyDigestItem = {
  id: string;
  name: string;
  unit: string;
  stockQty: number;
  lowStockThreshold: number;
  inventoryAlertStatus: InventoryAlertStatus;
};

type RenderOptions = {
  now: Date;
  appBaseUrl?: string;
};

const font = "Inter, 'Segoe UI', Arial, sans-serif";
const wrap = "word-wrap:break-word;word-break:break-word;overflow-wrap:anywhere;";
const dateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: CAFE_TIMEZONE,
  dateStyle: "medium",
});
const timeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: CAFE_TIMEZONE,
  timeStyle: "short",
});
const percentFormatter = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

// Inline colors are the fallback for clients that strip the dark-mode media query.
const light = {
  canvas: "background-color:#FEF8EF;color:#301A0C;",
  card: "background-color:#FFFEFA;color:#301A0C;border-color:#E5D3BD;",
  header: "background-color:#49260F;color:#FFF9ED;border-color:#FEBE4E;",
  gold: "color:#FEBE4E;",
  muted: "color:#78614F;",
  surface: "background-color:#F9EDDD;border-color:#E5D3BD;",
  outline: "border-color:#E5D3BD;",
  warning: "background-color:#EBAA2D;color:#3E2005;",
  warningBorder: "border-color:#EBAA2D;",
  danger: "color:#B91C1C;",
  dangerSurface: "background-color:#FEE2E2;border-color:#E7000B;",
  success: "border-color:#2C9B53;",
  action: "background-color:#49260F;color:#FFF9ED;",
};

const dark: typeof light = {
  canvas: "background-color:#090A0D;color:#F2F3F5;",
  card: "background-color:#15171B;color:#F2F3F5;border-color:#393D44;",
  header: "background-color:#0D1013;color:#F2F3F5;border-color:#F9B73F;",
  gold: "color:#F9B73F;",
  muted: "color:#AAAEB6;",
  surface: "background-color:#272A2F;border-color:#393D44;",
  outline: "border-color:#393D44;",
  warning: "background-color:#F0B13F;color:#2E1603;",
  warningBorder: "border-color:#F0B13F;",
  danger: "color:#FF6467;",
  dangerSurface: "background-color:#391D23;border-color:#FF6467;",
  success: "border-color:#49B86C;",
  action: "background-color:#F9B73F;color:#101214;",
};

type ThemeRole = keyof typeof light;

const darkStyles = (Object.keys(dark) as ThemeRole[])
  .map((role) => {
    const declarations = dark[role].split(";").filter(Boolean);
    return `.email-${role}{${declarations.map((rule) => `${rule}!important;`).join("")}}`;
  })
  .join("\n");

function theme(roles: ThemeRole[], style = "", className = "") {
  const classes = [...roles.map((role) => `email-${role}`), className].filter(Boolean).join(" ");
  return `class="${classes}" style="${roles.map((role) => light[role]).join("")}${style}"`;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function timestamp(now: Date) {
  return `${dateFormatter.format(now)} · ${timeFormatter.format(now)} (UTC+3)`;
}

function quantity(value: number, unit = "") {
  return Number.isFinite(value) ? [String(value), unit].filter(Boolean).join(" ") : "Unavailable";
}

function thresholdRatio(stock: number, threshold: number) {
  if (!Number.isFinite(stock) || !Number.isFinite(threshold) || threshold <= 0) return null;
  const ratio = stock / threshold;
  return Number.isFinite(ratio * 100) ? ratio : null;
}

function isAtThreshold(stock: number, threshold: number) {
  return Number.isFinite(threshold) && threshold > 0 && stock === threshold;
}

function inventoryLink(
  appBaseUrl: string | undefined,
  path: "/admin/inventory" | "/admin/products",
) {
  const origin = appBaseUrl?.trim();
  if (!origin || !/^https:\/\/[^/?#@\\\s]+\/?$/i.test(origin)) return null;

  try {
    const base = new URL(origin);
    if (base.protocol === "https:" && base.pathname === "/" && !base.username && !base.password) {
      return new URL(path, base.origin).href;
    }
  } catch {
    // An unavailable app origin should never prevent an inventory email.
  }
  return null;
}

function action(label: string, href: string | null) {
  if (!href) return "";
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;">
    <tr><td align="center" ${theme(["action"], "border-radius:12px;")}>
      <a href="${escapeHtml(href)}" ${theme(["action"], "display:block;padding:12px 8px;border-radius:12px;font-size:16px;font-weight:700;line-height:20px;text-decoration:none;")}>
        ${label} &rarr;
      </a>
    </td></tr>
  </table>`;
}

function emailLayout(
  title: string,
  footer: "inventory alert" | "daily inventory report",
  content: string,
) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${escapeHtml(title)}</title>
  <style>
    @media (min-width: 480px) {
      .email-outer { padding:20px!important; }
      .email-content { padding:24px!important; }
    }
    @media (prefers-color-scheme: dark) {
      ${darkStyles}
    }
  </style>
</head>
<body ${theme(["canvas"], `margin:0;font:14px/1.45 ${font};`)}>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" ${theme(["canvas"], `font:14px/1.45 ${font};`)}>
    <tr><td align="center" class="email-outer" style="padding:12px;">
      <!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" ${theme(["card"], "max-width:600px;table-layout:fixed;border-width:1px;border-style:solid;border-radius:12px;")}>
        <tr><td align="left" ${theme(["header"], "padding:16px;border-bottom-width:4px;border-bottom-style:solid;border-radius:11px 11px 0 0;", "email-content")}>
          <p style="margin:0;font-size:22px;font-weight:700;line-height:1.2;">Mash Allah Cafe</p>
          <p ${theme(["gold"], "margin:3px 0 0;font-size:13px;")}>Inventory Management</p>
        </td></tr>
        <tr><td align="left" class="email-content" style="padding:16px;${wrap}">${content}</td></tr>
        <tr><td align="center" ${theme(["surface", "muted"], "padding:9px 10px;border-radius:0 0 11px 11px;font-size:12px;")}>
          Mash Allah Cafe · Automated ${footer}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
}

function meter(ratio: number) {
  const width = Math.round(Math.min(1, Math.max(0, ratio)) * 1000) / 10;
  return `<table role="presentation" aria-hidden="true" width="100%" cellspacing="0" cellpadding="0" ${theme(["surface"], "table-layout:fixed;border-radius:6px;")}>
    <tr>
      ${width > 0 ? `<td width="${width}%" height="8" ${theme(["warning"], "border-radius:6px;font-size:1px;line-height:8px;")}>&nbsp;</td>` : ""}
      ${width < 100 ? '<td height="8" style="font-size:1px;line-height:8px;">&nbsp;</td>' : ""}
    </tr>
  </table>`;
}

function metric(label: string, value: string, roles: ThemeRole[], border = "") {
  return `<td width="49%" valign="top" ${theme(roles, `padding:10px;border-radius:12px;${border}${wrap}`)}>
    <p ${theme(["muted"], "margin:0 0 3px;font-size:12px;")}>${label}</p>
    <p style="margin:0;font-size:27px;line-height:1.2;font-weight:700;">${escapeHtml(value)}</p>
  </td>`;
}

export function renderInventoryAlert(alert: InventoryAlert, { now, appBaseUrl }: RenderOptions) {
  const out = alert.status === "OUT";
  const itemType = alert.itemType.toLowerCase();
  const status = out ? "OUT OF STOCK" : "LOW STOCK";
  const description = out
    ? `This ${itemType} is out of stock.`
    : isAtThreshold(alert.stockQty, alert.lowStockThreshold)
      ? `This ${itemType} has reached its low stock threshold.`
      : `This ${itemType} is below its low stock threshold.`;
  const advisory = out ? "Immediate attention required" : "Restocking recommended";
  const nextStep = out
    ? `Review this ${itemType} and arrange restocking.`
    : `Review this ${itemType} before it runs out.`;
  const date = timestamp(now);
  const stock = quantity(alert.stockQty);
  const threshold = quantity(alert.lowStockThreshold);
  const ratio = thresholdRatio(alert.stockQty, alert.lowStockThreshold);
  const relativeStock = ratio === null ? "Unavailable" : percentFormatter.format(ratio);
  const href = inventoryLink(
    appBaseUrl,
    alert.itemType === "Product" ? "/admin/products" : "/admin/inventory",
  );
  const html = emailLayout(
    status,
    "inventory alert",
    `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;margin-bottom:10px;">
      <tr>
        <td valign="middle"><span ${theme(out ? ["dangerSurface", "danger"] : ["warning"], "display:inline-block;padding:5px 9px;border-radius:18px;font-size:12px;font-weight:700;")}>
          <span aria-hidden="true">${out ? "●" : "△"}</span> ${status}
        </span></td>
        <td valign="middle" align="right" ${theme(["muted"], "padding-left:6px;font-size:12px;")}>${escapeHtml(date)}</td>
      </tr>
    </table>
    <h1 style="margin:0;font-size:26px;line-height:1.2;${wrap}">${escapeHtml(alert.itemName)}</h1>
    <p ${theme(["muted"], "margin:4px 0 14px;")}>${escapeHtml(description)}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;margin-bottom:12px;">
      <tr>
        ${metric("Current stock", stock, out ? ["dangerSurface", "danger"] : ["surface"])}
        <td width="8" style="font-size:1px;">&nbsp;</td>
        ${metric("Low threshold", threshold, ["outline"], "border-width:1px;border-style:solid;")}
      </tr>
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:4px;">
      <tr><td ${theme(["muted"])}>Stock relative to threshold</td>
        <td align="right" style="padding-left:5px;font-weight:700;">${escapeHtml(relativeStock)}</td></tr>
    </table>
    ${ratio === null ? "" : meter(ratio)}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:14px;">
      <tr><td ${theme(out ? ["dangerSurface"] : ["surface", "warningBorder"], "padding:10px;border-width:1px;border-style:solid;border-radius:12px;")}>
        <p ${theme(out ? ["danger"] : [], "margin:0;font-size:15px;font-weight:700;")}>${advisory}</p>
        <p ${theme(["muted"], "margin:3px 0 0;")}>${escapeHtml(nextStep)}</p>
      </td></tr>
    </table>
    ${action("View inventory", href)}
  `,
  );
  const text = [
    "Mash Allah Cafe · Inventory Management",
    date,
    status,
    `${alert.itemType}: ${alert.itemName}`,
    description,
    `Current stock: ${stock}`,
    `Low threshold: ${threshold}`,
    `Stock relative to threshold: ${relativeStock}`,
    advisory,
    nextStep,
    ...(href ? [`View inventory: ${href}`] : []),
    "Mash Allah Cafe · Automated inventory alert",
  ].join("\n");

  return { html, text };
}

function summaryTile(
  label: string,
  count: number,
  roles: ThemeRole[],
  labelRoles: ThemeRole[] = [],
) {
  return `<td valign="top" width="32%" ${theme(roles, "padding:8px;border-radius:12px;")}>
    <p style="margin:0;font-size:25px;font-weight:700;line-height:1.2;">${count}</p>
    <p ${theme(labelRoles, "margin:3px 0 0;font-size:12px;")}>${label}</p>
  </td>`;
}

function sectionHeading(label: string, out: boolean) {
  return `<h2 style="margin:12px 0 5px;font-size:17px;line-height:1.3;">
    <span aria-hidden="true" ${theme(out ? ["danger"] : ["gold"])}>${out ? "●" : "△"}</span> ${label}
  </h2>`;
}

function digestRow(
  item: DailySupplyDigestItem,
  ratio: number | null,
  position: "first" | "next" | "out",
) {
  const out = position === "out";
  const status = out
    ? "OUT OF STOCK"
    : isAtThreshold(item.stockQty, item.lowStockThreshold)
      ? "AT THRESHOLD"
      : "LOW STOCK";
  const stock = quantity(item.stockQty, item.unit);
  const threshold = quantity(item.lowStockThreshold, item.unit);
  const urgent = "Immediate attention required";
  const html = `<tr><td ${theme(position === "next" ? ["outline"] : [], `padding:8px 10px;${position === "next" ? "border-top-width:1px;border-top-style:solid;" : ""}`)}>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;">
      <tr>
        <td width="56%" valign="top" style="font-size:15px;font-weight:700;${wrap}">${escapeHtml(item.name)}</td>
        <td width="44%" valign="top" align="right" style="padding-left:4px;">
          <span ${theme(out ? ["danger"] : ["surface"], "display:inline-block;padding:2px 5px;border-radius:12px;font-size:12px;font-weight:700;line-height:1.25;")}>${status}</span>
        </td>
      </tr>
      <tr>
        <td valign="top" ${theme(out ? ["danger"] : [], `font-weight:700;font-size:${out ? 20 : 14}px;${wrap}`)}>${escapeHtml(stock)}</td>
        <td valign="middle" align="right" ${theme(["muted"], `padding-left:4px;font-size:12px;${wrap}`)}>Threshold: ${escapeHtml(threshold)}</td>
      </tr>
    </table>
    ${
      out
        ? `<p ${theme(["danger"], "margin:2px 0 0;")}>${urgent}</p>`
        : ratio === null
          ? ""
          : `<div style="margin-top:4px;">${meter(ratio)}</div>`
    }
  </td></tr>`;
  const text = `${item.name} — ${status}\nCurrent stock: ${stock} · Threshold: ${threshold}${out ? `\n${urgent}` : ""}`;
  return { html, text };
}

export function renderDailyInventoryDigest(
  items: readonly DailySupplyDigestItem[],
  { now, appBaseUrl }: RenderOptions,
) {
  const out = items.filter((item) => item.inventoryAlertStatus === "OUT");
  const low = items
    .filter((item) => item.inventoryAlertStatus === "LOW")
    .map((item) => ({ item, ratio: thresholdRatio(item.stockQty, item.lowStockThreshold) }))
    .sort((left, right) => {
      const a = left.ratio ?? Infinity;
      const b = right.ratio ?? Infinity;
      if (a !== b) return a < b ? -1 : 1;
      return (
        left.item.name.localeCompare(right.item.name, "en") ||
        left.item.id.localeCompare(right.item.id, "en")
      );
    });
  const total = out.length + low.length;
  const heading = "Daily inventory report";
  const intro =
    total === 0
      ? "All internal supplies are OK."
      : total === 1
        ? "1 supply requires your attention today."
        : `${total} supplies require your attention today.`;
  const date = timestamp(now);
  const href = inventoryLink(appBaseUrl, "/admin/inventory");
  const outRows = out.map((item) => digestRow(item, null, "out"));
  const lowRows = low.map(({ item, ratio }, index) =>
    digestRow(item, ratio, index === 0 ? "first" : "next"),
  );
  const gap = '<td width="6" style="font-size:1px;">&nbsp;</td>';
  const html = emailLayout(
    heading,
    "daily inventory report",
    `
    <p ${theme(["muted"], "margin:0 0 3px;font-size:12px;")}>${escapeHtml(date)}</p>
    <h1 style="margin:0;font-size:26px;line-height:1.2;">${heading}</h1>
    <p ${theme(["muted"], "margin:4px 0 10px;")}>${intro}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;">
      <tr>
        ${summaryTile("Total alerts", total, ["surface"], ["muted"])}
        ${gap}
        ${summaryTile("Out of stock", out.length, out.length ? ["dangerSurface", "danger"] : ["surface"], out.length ? [] : ["muted"])}
        ${gap}
        ${summaryTile("Low stock", low.length, low.length ? ["warning"] : ["surface"], low.length ? [] : ["muted"])}
      </tr>
    </table>
    ${
      outRows.length
        ? sectionHeading("Out of stock", true) +
          outRows
            .map(
              ({ html }) =>
                `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" ${theme(["dangerSurface"], "margin-bottom:5px;border-width:1px;border-style:solid;border-radius:12px;")}>${html}</table>`,
            )
            .join("")
        : ""
    }
    ${
      lowRows.length
        ? `${sectionHeading("Low stock", false)}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" ${theme(["outline"], "border-width:1px;border-style:solid;border-radius:12px;")}>
        ${lowRows.map(({ html }) => html).join("")}
      </table>`
        : ""
    }
    ${
      total === 0
        ? `<p ${theme(["success"], "margin:12px 0 0;padding:10px;border-width:1px;border-style:solid;border-radius:12px;font-weight:700;")}>
      ✓ No restocking alerts today
    </p>`
        : ""
    }
    ${action("Manage inventory", href)}
  `,
  );
  const text = [
    "Mash Allah Cafe · Inventory Management",
    date,
    heading,
    intro,
    `Total alerts: ${total} · Out of stock: ${out.length} · Low stock: ${low.length}`,
    ...(outRows.length ? ["", "Out of stock", ...outRows.map((row) => row.text)] : []),
    ...(lowRows.length ? ["", "Low stock", ...lowRows.map((row) => row.text)] : []),
    ...(total === 0 ? ["No restocking alerts today"] : []),
    ...(href ? [`Manage inventory: ${href}`] : []),
    "Mash Allah Cafe · Automated daily inventory report",
  ].join("\n");

  return { html, text };
}
