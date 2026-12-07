(() => {
  let preference = 'system';
  try { preference = localStorage.getItem('duramente-theme') || 'system'; } catch {}
  const resolved = ['dark', 'light'].includes(preference)
    ? preference
    : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.querySelector('meta[name="theme-color"]').content = resolved === 'dark' ? '#161618' : '#F5F5F7';
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = preference;
})();
