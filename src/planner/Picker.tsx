import {
  For,
  Show,
  createEffect,
  createSignal,
  createUniqueId,
  onCleanup,
  type JSX,
} from "solid-js";
import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";

export function Picker<Key extends string>(props: {
  label: string;
  value: Key;
  items: Record<Key, string>;
  apply: (key: Key) => void;
  children?: JSX.Element;
}) {
  const id = createUniqueId();
  const keys = Object.keys(props.items) as Key[];
  const [open, setOpen] = createSignal(false);
  let container!: HTMLDivElement;
  let button!: HTMLButtonElement;
  let menu!: HTMLDivElement;

  const close = () => setOpen(false);
  const outside = (event: Event) => {
    if (!container.contains(event.target as Node)) close();
  };
  const move = (index: number) => {
    const next = (index + keys.length) % keys.length;
    (menu.children[next] as HTMLButtonElement).focus({ preventScroll: true });
  };
  const show = () => {
    setOpen(true);
    const rect = button.getBoundingClientRect();
    const above =
      rect.bottom + menu.offsetHeight + 12 > innerHeight && rect.top > menu.offsetHeight;
    menu.style.top = (above ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6) + "px";
    menu.style.right = Math.max(8, innerWidth - rect.right) + "px";
    move(keys.indexOf(props.value));
  };
  createEffect(() => {
    if (!open()) return;
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", close);
    onCleanup(() => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
    });
  });
  const dismiss = () => {
    button.focus({ preventScroll: true });
    close();
  };
  return (
    <div
      class="picker"
      ref={(el) => {
        container = el;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open()) {
          e.stopPropagation();
          dismiss();
          return;
        }
        const next = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!next && e.key !== "Home" && e.key !== "End") return;
        e.preventDefault();
        if (!open()) show();
        const index = Array.prototype.indexOf.call(menu.children, e.target);
        if (e.key === "Home") move(0);
        else if (e.key === "End") move(-1);
        else if (index >= 0) move(index + next);
      }}
    >
      <button
        ref={(el) => {
          button = el;
        }}
        class="picker-trigger"
        type="button"
        aria-label={props.label + ", " + props.items[props.value]}
        aria-expanded={open()}
        aria-haspopup="menu"
        aria-controls={open() ? id : undefined}
        onClick={() => (open() ? close() : show())}
      >
        {props.children ?? props.items[props.value]}
        <ChevronDown size={15} />
      </button>
      <Show when={open()}>
        <div
          class="picker-menu"
          ref={(el) => {
            menu = el;
          }}
          id={id}
          role="menu"
          aria-label={props.label}
        >
          <For each={keys}>
            {(key) => (
              <button
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={props.value === key}
                onClick={() => {
                  dismiss();
                  if (props.value !== key) props.apply(key);
                }}
              >
                {props.items[key]}
                <Show when={props.value === key}>
                  <Check size={16} strokeWidth={2.5} />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
