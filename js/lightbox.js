// Simple image viewer for the screenshots in "Where I have done this before".
// Uses the native <dialog>: Escape closes it and focus stays inside while it is open.
// Without JavaScript the thumbnails are plain links to the full image.

const dialog = document.getElementById('lightbox');

if (dialog && typeof dialog.showModal === 'function') {
  const img = document.getElementById('lightbox-img');
  const caption = document.getElementById('lightbox-caption');
  const closeBtn = document.getElementById('lightbox-close');
  let opener = null;

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-lightbox]');
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opener = link;
    img.src = link.getAttribute('href');
    img.alt = link.querySelector('img')?.alt || '';
    caption.textContent = link.dataset.caption || '';
    dialog.showModal();
    document.documentElement.classList.add('lightbox-open');
    closeBtn.focus();
  });

  closeBtn.addEventListener('click', () => dialog.close());

  // A click on the dark area around the image closes the viewer too.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  dialog.addEventListener('close', () => {
    document.documentElement.classList.remove('lightbox-open');
    img.removeAttribute('src');
    opener?.focus();
    opener = null;
  });
}
