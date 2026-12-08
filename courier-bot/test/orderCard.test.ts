import { describe, expect, test } from "bun:test";
import { escapeHtml, formatOrderCard, onTheWayKeyboard, orderKeyboard } from "../src/orderCard";
import { courierOrder } from "./fixtures";

describe("order card", () => {
  test("escapes all backend-provided text before Telegram HTML parsing", () => {
    const card = formatOrderCard(
      42,
      courierOrder({
        customerName: "<b>A & B</b>",
        customerPhone: "<script>alert('x')</script>",
        landmarkAddress: 'Cafe "<unsafe>" & home',
        courierNotes: "Use > side < door",
      }),
    );

    expect(card).not.toContain("<script>");
    expect(card).not.toContain("<unsafe>");
    expect(card).toContain("&lt;b&gt;A &amp; B&lt;/b&gt;");
    expect(card).toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
    expect(card).toContain("Cafe &quot;&lt;unsafe&gt;&quot; &amp; home");
    expect(card).toContain("Use &gt; side &lt; door");
    expect(escapeHtml("already &lt; encoded")).toBe("already &amp;lt; encoded");
  });

  test("READY and ON_THE_WAY expose only their valid transition", () => {
    const ready = JSON.stringify(orderKeyboard(42, 41.3, 69.2));
    const onTheWay = JSON.stringify(onTheWayKeyboard(42, 41.3, 69.2));

    expect(ready).toContain("on_my_way:42");
    expect(ready).not.toContain("delivered:42");
    expect(onTheWay).toContain("delivered:42");
    expect(onTheWay).not.toContain("on_my_way:42");
  });
});
