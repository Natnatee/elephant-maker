"use client";

import { useSyncExternalStore } from "react";

const FILTER_EVENT = "elephant-maker:project-filters";
const snapshot = () => window.location.search;
const serverSnapshot = () => "";
function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(FILTER_EVENT, notify);
  return () => { window.removeEventListener("popstate", notify); window.removeEventListener(FILTER_EVENT, notify); };
}
export function projectSearchParams(query: string) {
  const params = new URLSearchParams(query);
  return { search: params.get("q") || "", sort: params.get("sort") === "title" ? "title" : "newest" };
}
export function useProjectSearch() {
  return projectSearchParams(useSyncExternalStore(subscribe, snapshot, serverSnapshot));
}
export function projectSearchUrl(search: string, sort: string) {
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (sort === "title") params.set("sort", "title");
  return `/${params.size ? `?${params}` : ""}#explore`;
}
export function updateProjectSearch(search: string, sort: string) {
  // Filter locally on the gallery without a request or remounting its selected tags/cards.
  const url = new URL(window.location.href);
  if (search) url.searchParams.set("q", search); else url.searchParams.delete("q");
  if (sort === "title") url.searchParams.set("sort", "title"); else url.searchParams.delete("sort");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new Event(FILTER_EVENT));
}
