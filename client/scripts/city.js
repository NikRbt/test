export function initCity(onOpen) {
  document.querySelectorAll("[data-open]").forEach(button => {
    button.addEventListener("click", () => onOpen(button.dataset.open));
  });
}
