// Before the first paint, so a dark window never flashes white.
document.documentElement.dataset.theme = localStorage.getItem('theme') || '';
