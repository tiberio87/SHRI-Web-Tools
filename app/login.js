const form = document.getElementById('loginForm');
const button = form.querySelector('button');
const errorBox = document.getElementById('loginError');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.textContent = '';
  button.disabled = true;
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: form.username.value, password: form.password.value })
    });
    if (response.ok) {
      window.location.assign('/');
      return;
    }
    const data = await response.json().catch(() => ({}));
    errorBox.textContent = data.error || `Errore ${response.status}`;
    form.password.select();
  } catch {
    errorBox.textContent = 'Server non raggiungibile.';
  } finally {
    button.disabled = false;
  }
});
