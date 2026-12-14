(function () {
  "use strict";

  const STORAGE_KEY = "light-todo-items";

  const form = document.getElementById("todo-form");
  const input = document.getElementById("todo-input");
  const list = document.getElementById("todo-list");
  const count = document.getElementById("todo-count");
  const emptyHint = document.getElementById("empty-hint");
  const clearDoneBtn = document.getElementById("clear-done");
  const template = document.getElementById("todo-item-template");

  /** @type {{id:string,text:string,done:boolean}[]} */
  let todos = load();

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(todos));
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function render() {
    list.innerHTML = "";
    for (const todo of todos) {
      const node = template.content.firstElementChild.cloneNode(true);
      const checkbox = node.querySelector(".todo-check");
      const text = node.querySelector(".todo-text");
      const delBtn = node.querySelector(".btn-delete");

      checkbox.checked = todo.done;
      text.textContent = todo.text;
      node.classList.toggle("done", todo.done);

      checkbox.addEventListener("change", () => {
        todo.done = checkbox.checked;
        node.classList.toggle("done", todo.done);
        save();
        updateStats();
      });

      delBtn.addEventListener("click", () => {
        todos = todos.filter((t) => t.id !== todo.id);
        save();
        render();
      });

      list.appendChild(node);
    }
    emptyHint.classList.toggle("hidden", todos.length > 0);
    updateStats();
  }

  function updateStats() {
    const doneCount = todos.filter((t) => t.done).length;
    count.textContent = `共 ${todos.length} 项，已完成 ${doneCount} 项`;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    todos.push({ id: uid(), text, done: false });
    input.value = "";
    input.focus();
    save();
    render();
  });

  clearDoneBtn.addEventListener("click", () => {
    todos = todos.filter((t) => !t.done);
    save();
    render();
  });

  render();
})();
