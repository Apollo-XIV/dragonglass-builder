import { afterEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { createProseEditor, setForceFallback } from "../../src/obsidian/ui/editor-prototype/prose-editor";

/** Just enough of a textarea and its container: the tests run in node, with no DOM. */
class FakeElement {
  value = "";
  placeholder = "";
  className = "";
  rows = 0;
  scrollHeight = 40;
  style: Record<string, string> = {};
  children: FakeElement[] = [];
  parent?: FakeElement;
  focused = false;
  selection?: [number, number];
  private listeners = new Map<string, Set<() => void>>();
  ownerDocument = { createElement: () => new FakeElement() };

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove(): void {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = undefined;
  }
  addEventListener(type: string, fn: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  listenerCount(): number {
    return [...this.listeners.values()].reduce((n, s) => n + s.size, 0);
  }
  fire(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
  focus(): void {
    this.focused = true;
  }
  setSelectionRange(a: number, b: number): void {
    this.selection = [a, b];
  }
}

const mount = () => new FakeElement();
const asContainer = (el: FakeElement) => el as unknown as HTMLElement;

afterEach(() => setForceFallback(false));

describe("createProseEditor", () => {
  it("never throws when the embed registry is missing, and falls back", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const container = mount();
    const handle = createProseEditor({ workspace: {} } as unknown as App, asContainer(container), { value: "x", onChange: () => {} });
    expect(handle.kind).toBe("fallback");
    expect(warn).toHaveBeenCalledTimes(1);
    handle.destroy();
    warn.mockRestore();
  });

  it("with the forced flag, is the fallback and honours the whole contract", () => {
    setForceFallback(true);
    const container = mount();
    const changes: string[] = [];
    const events: string[] = [];
    const handle = createProseEditor({} as App, asContainer(container), {
      value: "Hello",
      placeholder: "Write the description…",
      onChange: (v) => changes.push(v),
      onFocus: () => events.push("focus"),
      onBlur: () => events.push("blur"),
    });
    expect(handle.kind).toBe("fallback");
    const area = container.children[0];
    expect(area.placeholder).toBe("Write the description…");
    expect(handle.getValue()).toBe("Hello");
    expect(area.style.height).toBe("40px");

    area.value = "Hello there";
    area.fire("input");
    expect(changes).toEqual(["Hello there"]);

    handle.setValue("Hello there");
    handle.setValue("From JSON");
    expect(handle.getValue()).toBe("From JSON");
    expect(changes).toEqual(["Hello there"]);

    handle.focus();
    expect(area.focused).toBe(true);
    expect(area.selection).toEqual([9, 9]);
    area.fire("focus");
    area.fire("blur");
    expect(events).toEqual(["focus", "blur"]);

    handle.destroy();
    handle.destroy();
    expect(container.children).toHaveLength(0);
    expect(area.listenerCount()).toBe(0);
    handle.setValue("after");
    expect(handle.getValue()).toBe("From JSON");
  });
});
