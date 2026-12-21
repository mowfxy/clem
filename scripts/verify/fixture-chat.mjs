// Home has no message box of its own (26cb115): what was typed there went to the main thread, so checks that only need
// "a chat outside any subject" open the main thread from the sidebar, as a person does.

/** Opens the main thread from the sidebar and waits for its message box. */
export async function openMainThread(page) {
  await page.locator(".sidebar .nav-item", { hasText: "Clem" }).first().click();
  await page.locator(".chat-view.main-thread").waitFor({ timeout: 8000 });
  await page.getByLabel("Your message").waitFor({ timeout: 8000 });
}

/** Starts a new chat in a subject or project from its "New chat in" button in the sidebar. */
export async function openSpaceChat(page, name) {
  await page.getByRole("button", { name: "New chat in " + name, exact: true }).first().click({ force: true });
  await page.locator(".chat-view.main-thread").waitFor({ state: "detached" });
  await page.getByLabel("Your message").waitFor({ timeout: 8000 });
}
