const checkboxes = Array.from(document.querySelectorAll('.demo-check input'));
const progressFill = document.getElementById('demo-prog-fill');
const progressText = document.getElementById('demo-prog-text');

const isTicked = (checkbox: Element): boolean => checkbox instanceof HTMLInputElement && checkbox.checked;

function syncProgress(): void {
  const done = checkboxes.filter(isTicked).length;
  const total = checkboxes.length;
  const percent = total ? Math.round((done / total) * 100) : 0;
  if (progressFill) progressFill.style.width = `${percent}%`;
  if (progressText) progressText.textContent = `${done} / ${total}`;
}

function trackChecklistProgress(): void {
  checkboxes.forEach(checkbox => checkbox.addEventListener('change', syncProgress));
  syncProgress();
}

export { trackChecklistProgress };
