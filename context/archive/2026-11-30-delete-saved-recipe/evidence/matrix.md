# Saved recipe deletion browser verification

The existing recipe detail fixture was served from the static UI preview build. Playwright intercepted the DELETE request and the dashboard destination. The API and database contracts were exercised separately.

| State | Light desktop, 1440 × 900 | Dark mobile, 390 × 844 |
| --- | --- | --- |
| Ready | [Screenshot](light-ready.png) | [Screenshot](dark-ready.png) |
| Cancel confirmation | Zero DELETE requests | Zero DELETE requests |
| Confirm and wait | Disabled button shows progress | Disabled button shows progress |
| HTTP 500 | Alert is shown and focus returns to the button. [Screenshot](light-error.png) | Alert is scrolled into view and focus returns to the button. [Screenshot](dark-error.png) |
| Retry and HTTP 204 | Navigates to the dashboard with a success flag | Navigates to the dashboard with a success flag |
