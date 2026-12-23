import React, { type ReactNode } from "react";
import clsx from "clsx";
import Head from "@docusaurus/Head";
import Link from "@docusaurus/Link";
import { HtmlClassNameProvider, ThemeClassNames } from "@docusaurus/theme-common";
import { BlogPostProvider, useBlogPost } from "@docusaurus/plugin-content-blog/client";
import { blogPostContainerID } from "@docusaurus/utils-common";
import BlogPostPageMetadata from "@theme/BlogPostPage/Metadata";
import BlogPostPageStructuredData from "@theme/BlogPostPage/StructuredData";
import ContentVisibility from "@theme/ContentVisibility";
import Layout from "@theme/Layout";
import MDXContent from "@theme/MDXContent";
import type { Props } from "@theme/BlogPostPage";
import { PostDate } from "../../components/blog/PostDate";

function Post({ children }: { children: ReactNode }): ReactNode {
  const { metadata, assets } = useBlogPost();
  const [author] = metadata.authors;
  const portrait = assets.authorsImageUrls[0] ?? author?.imageURL;
  return (
    <main className="qb-page">
      {typeof metadata.frontMatter.image_alt === "string" ? <Head><meta property="og:image:alt" content={metadata.frontMatter.image_alt} /></Head> : null}
      <article>
        <ContentVisibility metadata={metadata} />
        <header className="qb-head">
          <PostDate date={metadata.date} category={metadata.frontMatter.category} />
          <h1>{metadata.title}</h1>
          <p className="qb-lead">{metadata.description}</p>
          {author ? (
            <p className="qb-by">
              {portrait ? <img src={portrait} alt="" width={36} height={36} /> : null}
              <span><strong>{author.name}</strong>{metadata.readingTime ? ` · ${Math.ceil(metadata.readingTime)} min read` : null}</span>
            </p>
          ) : null}
        </header>
        {/* The feed reads the article from this id. */}
        <div id={blogPostContainerID} className="markdown qb-body"><MDXContent>{children}</MDXContent></div>
      </article>
      <p className="qb-back"><Link to="/blog">All posts</Link></p>
    </main>
  );
}

/** One post as a page of its own: a centred title, one column of text and wider pictures. */
export default function BlogPostPage({ content: Content }: Props): ReactNode {
  return (
    <BlogPostProvider content={Content} isBlogPostPage>
      <HtmlClassNameProvider className={clsx(ThemeClassNames.wrapper.blogPages, ThemeClassNames.page.blogPostPage)}>
        <BlogPostPageMetadata />
        <BlogPostPageStructuredData />
        <Layout><Post><Content /></Post></Layout>
      </HtmlClassNameProvider>
    </BlogPostProvider>
  );
}
