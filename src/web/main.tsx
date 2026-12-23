import { render } from "preact";

import { App } from "./app.tsx";
import { Version } from "./version.tsx";

const root = document.getElementById("app");
if (root) {
  render(
    <>
      <App />
      <Version />
    </>,
    root,
  );
}
