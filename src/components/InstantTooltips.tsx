"use client";

import { useEffect, useId } from "react";
import { fullscreenElement } from "@/lib/useFullscreen";

function ownerOf(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>("[title]") : null;
}

function position(tip: HTMLElement, owner: HTMLElement) {
  const gap = 8;
  const anchor = owner.getBoundingClientRect();
  const { width, height } = tip.getBoundingClientRect();
  const x = anchor.left + (anchor.width - width) / 2;
  const below = anchor.bottom + gap;
  const y = below + height + gap <= window.innerHeight ? below : anchor.top - height - gap;
  tip.style.left = Math.round(Math.max(gap, Math.min(x, window.innerWidth - width - gap))) + "px";
  tip.style.top = Math.round(Math.max(gap, y)) + "px";
}

// Один элемент на всё приложение. Делегирование работает и в динамических
// таблицах, без сканирования DOM, таймеров и обработчиков на каждом движении.
export default function InstantTooltips() {
  const id = useId();
  useEffect(() => {
    const tip = document.createElement("div");
    tip.id = id;
    tip.className = "instant-tooltip";
    tip.setAttribute("role", "tooltip");
    let active: HTMLElement | null = null;
    let unlink: (() => void) | undefined;
    let keyboard = true;

    function release(restoreTitle = true) {
      if (!active) return;
      observer.disconnect();
      unlink?.();
      unlink = undefined;
      if (restoreTitle && active.getAttribute("title") === "") active.title = tip.textContent ?? "";
      active = null;
      tip.remove();
    }

    // Убираем системную подсказку до ухода курсора, в том числе после Escape.
    // Пустой title также блокирует наследование подсказки родителя.
    function update(owner: HTMLElement) {
      tip.textContent = owner.title;
      owner.title = "";
      if (!tip.hidden) position(tip, owner);
    }

    const observer = new MutationObserver((changes) => {
      if (!active) return;
      const changed = changes.some((change) => change.type === "attributes");
      if (!active.isConnected || (changed && !active.title)) {
        release(!changed);
      } else if (changed) {
        update(active);
        // Пропускаем собственную запись title="" при смене текста.
        observer.takeRecords();
      }
    });

    function show(target: EventTarget | null) {
      const owner = ownerOf(target);
      if (owner === active) return;
      release();
      if (!(owner instanceof HTMLElement) || !owner.title?.trim() || owner instanceof HTMLIFrameElement) return;

      active = owner;
      tip.hidden = false;
      (fullscreenElement() ?? document.body).append(tip);
      update(owner);

      const control = owner instanceof HTMLLabelElement ? owner.control ?? owner : owner;
      const iconOnly = control.matches("button, a") && !control.textContent?.trim()
        && !control.hasAttribute("aria-label") && !control.hasAttribute("aria-labelledby");
      const attr = iconOnly ? "aria-labelledby" : "aria-describedby";
      const prior = control.getAttribute(attr);
      const linked = prior ? prior + " " + id : id;
      control.setAttribute(attr, linked);
      unlink = () => {
        if (control.getAttribute(attr) !== linked) return;
        if (prior === null) control.removeAttribute(attr);
        else control.setAttribute(attr, prior);
      };

      // Следим только за подписью и удалением активного элемента или его
      // родителей. Изменения цен и перерисовки остальных строк не наблюдаем.
      observer.observe(owner, { attributes: true, attributeFilter: ["title"] });
      for (let parent = owner.parentElement; parent; parent = parent.parentElement) {
        observer.observe(parent, { childList: true });
      }
    }

    const controller = new AbortController();
    const { signal } = controller;
    const capture = { capture: true, signal };
    const dismiss = () => {
      if (active && !tip.hidden) tip.hidden = true;
    };
    document.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "touch" && !e.buttons) show(e.target);
    }, capture);
    document.addEventListener("pointerout", (e) => {
      if (active && ownerOf(e.relatedTarget) !== active) release();
    }, capture);
    document.addEventListener("focusin", (e) => {
      if (keyboard) show(e.target);
    }, capture);
    document.addEventListener("focusout", (e) => {
      if (active && ownerOf(e.target) === active) release();
    }, capture);
    document.addEventListener("pointerdown", () => {
      keyboard = false;
      dismiss();
    }, capture);
    document.addEventListener("keydown", (e) => {
      keyboard = true;
      if (e.key === "Escape") dismiss();
    }, capture);
    document.addEventListener("scroll", dismiss, capture);
    window.addEventListener("resize", () => {
      if (active && !tip.hidden) position(tip, active);
    }, { signal });
    window.addEventListener("blur", () => release(), { signal });
    return () => {
      controller.abort();
      release();
    };
  }, [id]);

  return null;
}
