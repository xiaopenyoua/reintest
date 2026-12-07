import { useState } from "react";
import { Composer } from "../components/Composer";

interface NewProjectPageProps {
  onCreate: (text: string) => void;
}

export function NewProjectPage({ onCreate }: NewProjectPageProps) {
  const [value, setValue] = useState("");

  return (
    <div className="new-project-main">
      <div className="new-project-inner">
        <div className="big-mark">R</div>
        <h1>What should we test?</h1>
        <p className="new-project-sub">
          Point the agent at your app. It sets up the project and writes the tests.
        </p>
        <Composer
          placeholder="Paste your app’s address or GitHub repo, or say what to test"
          value={value}
          onChange={setValue}
          onSend={() => {
            if (value.trim()) onCreate(value.trim());
          }}
          autoFocus
        />

        <div className="start-heading">Start from what you have</div>
        <div className="start-cards">
          <button className="start-card" onClick={() => setValue("https://")}>
            <div className="start-preview live">
              <span className="mini-url">https://</span>
              <span className="mini-cta">Test https://</span>
            </div>
            <strong>A live app</strong>
            <span>Reachable online</span>
          </button>
          <button className="start-card" onClick={() => setValue("github.com/")}>
            <div className="start-preview repo">
              <span className="mini-repo">owner/repo</span>
              <span className="mini-cta">Add GitHub Repo</span>
            </div>
            <strong>A repository</strong>
            <span>One per project</span>
          </button>
          <button className="start-card" onClick={() => setValue("Test the checkout flow first")}>
            <div className="start-preview focus">
              <span className="mini-flow">☑ Checkout <i>first</i></span>
              <span className="mini-flow muted">☐ Sign up</span>
              <span className="mini-cta">Focus on</span>
            </div>
            <strong>What matters most</strong>
            <span>Tested first</span>
          </button>
        </div>
        <div className="cli-hint">
          Or start with <button className="link-button">the CLI</button>
        </div>
      </div>
    </div>
  );
}
