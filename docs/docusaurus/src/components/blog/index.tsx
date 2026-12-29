import React, { type ReactNode } from "react";
import useBaseUrl from "@docusaurus/useBaseUrl";
import { Icon, type IconName } from "../kit/icons";
import styles from "./blog.module.css";

/*
 * Pictures for blog posts, wider than the text. Import them in an .mdx post:
 *   import { Figure, Screenshot, Tiles, FactoryAsCode } from "@site/src/components/blog";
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

/** Short facts side by side: an icon, two to four words and one line each. One column on a phone. */
export function Tiles({ items }: { items: { icon: IconName; title: string; line: ReactNode }[] }): ReactNode {
  return (
    <div className={styles.tiles}>
      <ul>
        {items.map(({ icon, title, line }) => (
          <li key={title}><Icon name={icon} size={20} /><strong>{title}</strong><span>{line}</span></li>
        ))}
      </ul>
    </div>
  );
}

type Tone = "plan" | "implement" | "verify";
type Stage = { yaml: string; name: string; line: string; tone: Tone; yours: boolean };

/**
 * The Bugfix factory, stage by stage. Every line is in factory/blueprints/bugfix/factory.yaml.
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
