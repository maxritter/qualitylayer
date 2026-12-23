import React, { type CSSProperties, type ReactNode } from "react";
import useBaseUrl from "@docusaurus/useBaseUrl";
import styles from "./blog.module.css";

/*
 * Pictures for blog posts, wider than the text. Import them in an .mdx post:
 *   import { Figure, Screenshot, FactoryAsCode, RunTimeline } from "@site/src/components/blog";
 */

/** A picture and the one line that says what it shows. */
export function Figure({ caption, children }: { caption: ReactNode; children: ReactNode }): ReactNode {
  return <figure className="qb-figure">{children}<figcaption>{caption}</figcaption></figure>;
}

/** An App picture stored as `<name>-light.webp` and `<name>-dark.webp`; each theme shows its own. */
export function Screenshot({ name, alt, width, height, caption }: { name: string; alt: string; width: number; height: number; caption: ReactNode }): ReactNode {
  const base = useBaseUrl("/img/blog/");
  return (
    <Figure caption={caption}>
      {(["light", "dark"] as const).map((theme) => (
        <a key={theme} className={styles.shot} data-theme-only={theme} href={`${base}${name}-${theme}.webp`} target="_blank" rel="noopener noreferrer" aria-label={`Open full size: ${alt}`}>
          <img src={`${base}${name}-${theme}.webp`} alt={alt} width={width} height={height} loading="lazy" decoding="async" />
        </a>
      ))}
    </Figure>
  );
}

type Tone = "plan" | "implement" | "verify";
type Stage = { yaml: string; name: string; line: string; tone: Tone; yours: boolean };

/**
 * The Bugfix factory, stage by stage. Every line is in factory/blueprints/bugfix/factory.yaml:
 * qualitylayer/tests/scripts/documented-factory-yaml.test.ts compares them.
 */
const BUGFIX: Stage[] = [
  {
    yaml: `reproduce:
  prompt: { file: stages/reproduce.md }
  gates:
    repro: { x-qualitylayer: { kind: approve } }`,
    name: "Reproduce", line: "Shows the bug on the unchanged code", tone: "plan", yours: true,
  },
  {
    yaml: `root-cause:
  prompt: { file: stages/root-cause.md }
  gates:
    plan: { x-qualitylayer: { kind: approve } }`,
    name: "Root cause", line: "Names the line and the smallest fix", tone: "plan", yours: true,
  },
  {
    yaml: `fix:
  prompt: { file: stages/fix.md }
  to: verify`,
    name: "Fix", line: "A failing test first, then the change", tone: "implement", yours: false,
  },
  {
    yaml: `verify:
  x-qualitylayer:
    suite: pre-pr
    parallel: [code, security, races, sql]
  gates:
    final: { x-qualitylayer: { kind: approve } }`,
    name: "Verify & PR", line: "Runs the checks, then fresh reviewers", tone: "verify", yours: true,
  },
];

/** Keys in the text colour, values quieter. */
function yamlLine(line: string, index: number): ReactNode {
  const [, indent = "", key = "", rest = ""] = /^(\s*)([\w-]+:)(.*)$/.exec(line) ?? [];
  return <span key={index} className={styles.yamlLine}>{indent}<b>{key}</b>{rest}{"\n"}</span>;
}

/** The file on the left and the path it draws on the right, one row per stage. */
export function FactoryAsCode({ caption }: { caption: ReactNode }): ReactNode {
  return (
    <Figure caption={caption}>
      <div className={styles.factory}>
        <div className={styles.factoryHead} aria-hidden="true"><span>factory.yaml</span><span>What it draws</span></div>
        <ol>
          {BUGFIX.map((stage) => (
            <li key={stage.name} data-tone={stage.tone}>
              <pre><code>{stage.yaml.split("\n").map(yamlLine)}</code></pre>
              <div className={styles.stage}>
                <strong>{stage.name}</strong>
                <span>{stage.line}</span>
                {stage.yours ? <em>You approve</em> : null}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Figure>
  );
}

type Part = { name: string; seconds: number; tone: Tone };

const clock = (seconds: number): string => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

/** How long each stage of one run took, drawn to scale. */
export function RunTimeline({ parts, caption }: { parts: Part[]; caption: ReactNode }): ReactNode {
  const total = parts.reduce((sum, part) => sum + part.seconds, 0);
  return (
    <Figure caption={caption}>
      <ol className={styles.run}>
        {parts.map((part) => (
          <li key={part.name} data-tone={part.tone} style={{ "--share": `${(100 * part.seconds) / total}%` } as CSSProperties}>
            <strong>{part.name}</strong>
            <span>{clock(part.seconds)}</span>
          </li>
        ))}
      </ol>
    </Figure>
  );
}
