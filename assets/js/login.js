"use strict";

document.getElementById("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const role = event.currentTarget.elements.role.value;
  const message = document.getElementById("login-message");
  if (!role) {
    message.textContent = "Select an administrator role.";
    return;
  }
  window.location.href = `admin/${role}/index.html`;
});
