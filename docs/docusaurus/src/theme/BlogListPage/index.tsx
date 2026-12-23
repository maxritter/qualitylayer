import React, { type ReactNode } from "react";
import clsx from "clsx";
import Link from "@docusaurus/Link";
import { PageMetadata, HtmlClassNameProvider, ThemeClassNames } from "@docusaurus/theme-common";
import BlogListPaginator from "@theme/BlogListPaginator";
import BlogListPageStructuredData from "@theme/BlogListPage/StructuredData";
import Layout from "@theme/Layout";
import SearchMetadata from "@theme/SearchMetadata";
import type { Props } from "@theme/BlogListPage";
import { PostDate } from "../../components/blog/PostDate";

/** `/img/blog/<post>.png` has a dark twin, `/img/blog/<post>-dark.png`, for this page. */
function Cover({ image }: { image: string }): ReactNode {
  return (
    <span className="qb-cover">
      <img data-theme-only="light" src={image} alt="" width={1200} height={630} />
      <img data-theme-only="dark" src={image.replace(/\.png$/, "-dark.png")} alt="" width={1200} height={630} loading="lazy" />
    </span>
  );
}

/** The newest post with its picture, then the others as a dated list. */
export default function BlogListPage(props: Props): ReactNode {
  const { metadata, items } = props;
  const { blogTitle, blogDescription, page } = metadata;
  const posts = items.map(({ content }) => content.metadata);
  const newest = page === 1 ? posts[0] : undefined;
  const others = newest ? posts.slice(1) : posts;
  const cover = newest?.frontMatter.image;
  return (
    <HtmlClassNameProvider className={clsx(ThemeClassNames.wrapper.blogPages, ThemeClassNames.page.blogListPage)}>
      <PageMetadata title={blogTitle} description={blogDescription} />
      <SearchMetadata tag="blog_posts_list" />
      <BlogListPageStructuredData {...props} />
      <Layout>
        <main className="qb-page qb-list">
          <header>
            <h1>Blog</h1>
            <p className="qb-lead">{blogDescription}</p>
          </header>
          {newest ? (
            <Link className="qb-newest" to={newest.permalink}>
              {cover ? <Cover image={cover} /> : null}
              <PostDate date={newest.date} category={newest.frontMatter.category} />
              <h2>{newest.title}</h2>
              <p>{newest.description}</p>
            </Link>
          ) : null}
          {others.length > 0 ? (
            <ul className="qb-others">
              {others.map((post) => (
                <li key={post.permalink}>
                  <Link to={post.permalink}>
                    <PostDate date={post.date} category={post.frontMatter.category} />
                    <span><strong>{post.title}</strong>{post.description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <BlogListPaginator metadata={metadata} />
        </main>
      </Layout>
    </HtmlClassNameProvider>
  );
}
