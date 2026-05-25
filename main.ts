import { Component, FileView, MarkdownRenderChild, normalizePath, Plugin, TFile, WorkspaceLeaf } from "obsidian";

const HTML_EXTENSION = "html";
const HTML_EMBED_VIEW_TYPE = "html-embed-view";

export default class HtmlEmbedPlugin extends Plugin {
  async onload() {
    this.registerView(HTML_EMBED_VIEW_TYPE, (leaf) => new HtmlFileView(leaf, this));
    this.registerExtensions([HTML_EXTENSION], HTML_EMBED_VIEW_TYPE);

    const appWithEmbedRegistry = this.app as unknown as AppWithEmbedRegistry;
    appWithEmbedRegistry.embedRegistry.registerExtensions([HTML_EXTENSION], (context, file, subpath) => {
      return new HtmlEmbedComponent(context.containerEl, file, this, subpath ?? "");
    });

    this.register(() => {
      appWithEmbedRegistry.embedRegistry.unregisterExtensions([HTML_EXTENSION]);
    });
  }
}

class HtmlFileView extends FileView {
  private renderer?: HtmlFrameRenderer;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: Plugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return HTML_EMBED_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.file?.basename ?? "HTML";
  }

  async onLoadFile(file: TFile) {
    this.contentEl.empty();
    const container = this.contentEl.createDiv({ cls: "html-embed-file-view" });
    this.renderer = new HtmlFrameRenderer(container, file, this.plugin);
    this.addChild(this.renderer);
  }

  async onUnloadFile() {
    this.renderer?.unload();
    this.renderer = undefined;
    this.contentEl.empty();
  }

  onResize() {
    this.renderer?.fitFrame();
  }
}

class HtmlEmbedComponent extends Component {
  private renderer?: HtmlFrameRenderer;
  private subpath: string;

  constructor(
    private readonly containerEl: HTMLElement,
    private readonly file: TFile,
    private readonly plugin: Plugin,
    subpath: string
  ) {
    super();
    this.subpath = subpath;
  }

  loadFile() {
    this.loadFileAsync();
  }

  async loadFileAsync() {
    this.containerEl.empty();
    this.containerEl.addClass("html-embed-component");
    this.renderer?.unload();
    this.renderer = new HtmlFrameRenderer(this.containerEl, this.file, this.plugin);
    this.addChild(this.renderer);
  }

  setSubpath(subpath: string) {
    this.subpath = subpath;
    this.loadFile();
  }

  onunload() {
    this.renderer?.unload();
  }
}

class HtmlFrameRenderer extends MarkdownRenderChild {
  private resizeObserver?: ResizeObserver;
  private contentResizeObserver?: ResizeObserver;
  private iframe?: HTMLIFrameElement;
  private frameWrap?: HTMLElement;
  private container?: HTMLElement;
  private printContainer?: HTMLElement;
  private resizeHandler = () => {
    this.setupContentResizeObserver();
    this.fitFrame();
  };

  constructor(
    containerEl: HTMLElement,
    private readonly file: TFile,
    private readonly plugin: Plugin
  ) {
    super(containerEl);
  }

  async onload() {
    this.container = this.containerEl.createDiv({ cls: "html-embed-container" });
    this.frameWrap = this.container.createDiv({ cls: "html-embed-frame-wrap" });
    this.printContainer = this.container.createDiv({ cls: "html-embed-print" });
    this.iframe = this.frameWrap.createEl("iframe", {
      cls: "html-embed-frame",
      attr: {
        title: this.file.basename,
        sandbox: "allow-same-origin",
        scrolling: "no"
      }
    });

    this.iframe.addEventListener("load", this.resizeHandler);
    window.addEventListener("resize", this.resizeHandler);

    const html = await this.plugin.app.vault.read(this.file);
    const preparedHtml = prepareHtmlForVaultResources(html, this.file, this.plugin);
    this.iframe.srcdoc = preparedHtml;
    this.renderPrintFallback(preparedHtml);

    this.resizeObserver = new ResizeObserver(this.resizeHandler);
    this.resizeObserver.observe(this.container);
  }

  onunload() {
    this.resizeObserver?.disconnect();
    this.contentResizeObserver?.disconnect();
    this.iframe?.removeEventListener("load", this.resizeHandler);
    window.removeEventListener("resize", this.resizeHandler);
  }

  private setupContentResizeObserver() {
    const doc = this.iframe?.contentDocument;
    if (!doc?.documentElement || !doc.body || this.contentResizeObserver) {
      return;
    }

    this.contentResizeObserver = new ResizeObserver(() => this.fitFrame());
    this.contentResizeObserver.observe(doc.documentElement);
    this.contentResizeObserver.observe(doc.body);
  }

  fitFrame() {
    if (!this.container || !this.frameWrap || !this.iframe) {
      return;
    }

    const availableWidth = Math.max(this.container.clientWidth, 1);
    this.iframe.style.transform = "scale(1)";
    this.iframe.style.width = `${availableWidth}px`;
    this.iframe.style.height = "auto";

    const doc = this.iframe.contentDocument;
    if (!doc?.documentElement || !doc.body) {
      return;
    }

    const naturalWidth = Math.min(measureContentWidth(doc), availableWidth);
    this.iframe.style.width = `${naturalWidth}px`;

    const width = Math.max(
      measureContentWidth(doc),
      naturalWidth,
      1
    );
    const height = measureDocumentHeight(doc);
    const scale = Math.min(1, availableWidth / width);

    this.iframe.style.width = `${width}px`;
    this.iframe.style.height = `${height}px`;
    this.iframe.style.transform = `scale(${scale})`;
    this.frameWrap.style.width = `${Math.ceil(width * scale)}px`;
    this.frameWrap.style.height = `${Math.ceil(height * scale)}px`;
  }

  private renderPrintFallback(html: string) {
    if (!this.printContainer) {
      return;
    }

    this.printContainer.empty();
    const parsedDoc = new DOMParser().parseFromString(html, "text/html");
    this.printContainer.appendChild(createPrintBaseStyle());

    for (const style of Array.from(parsedDoc.head.querySelectorAll("style"))) {
      const printStyle = style.cloneNode(true) as HTMLStyleElement;
      printStyle.media = "print";
      this.printContainer.appendChild(printStyle);
    }

    for (const link of Array.from(parsedDoc.head.querySelectorAll<HTMLLinkElement>("link[rel='stylesheet']"))) {
      const printLink = link.cloneNode(true) as HTMLLinkElement;
      printLink.media = "print";
      this.printContainer.appendChild(printLink);
    }

    const content = document.createElement("div");
    content.className = "html-embed-print-content";
    for (const child of Array.from(parsedDoc.body.childNodes)) {
      content.appendChild(child.cloneNode(true));
    }
    this.printContainer.appendChild(content);
  }
}

function createPrintBaseStyle(): HTMLStyleElement {
  const style = document.createElement("style");
  style.media = "print";
  style.textContent = `
    .html-embed-print {
      display: block;
      width: fit-content;
      max-width: 100%;
      margin: 0 auto;
      overflow: visible;
    }

    .html-embed-print .html-embed-print-content,
    .html-embed-print .html-embed-print-content * {
      box-sizing: border-box;
    }

    .html-embed-print .html-embed-print-content {
      width: fit-content;
      max-width: 100%;
      overflow: visible;
    }
  `;
  return style;
}

function prepareHtmlForVaultResources(html: string, file: TFile, plugin: Plugin): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const basePath = getParentPath(file.path);
  const resolveResourceUrl = (value: string) => resolveVaultResourceUrl(value, basePath, plugin);

  rewriteUrlAttribute(doc, "img[src]", "src", resolveResourceUrl);
  rewriteUrlAttribute(doc, "audio[src]", "src", resolveResourceUrl);
  rewriteUrlAttribute(doc, "video[src]", "src", resolveResourceUrl);
  rewriteUrlAttribute(doc, "source[src]", "src", resolveResourceUrl);
  rewriteUrlAttribute(doc, "track[src]", "src", resolveResourceUrl);
  rewriteUrlAttribute(doc, "iframe[src]", "src", resolveResourceUrl);
  rewriteUrlAttribute(doc, "embed[src]", "src", resolveResourceUrl);
  rewriteUrlAttribute(doc, "object[data]", "data", resolveResourceUrl);
  rewriteUrlAttribute(doc, "link[href]", "href", resolveResourceUrl);

  for (const element of Array.from(doc.querySelectorAll<HTMLElement>("[srcset]"))) {
    const srcset = element.getAttribute("srcset");
    if (srcset) {
      element.setAttribute("srcset", rewriteSrcset(srcset, resolveResourceUrl));
    }
  }

  for (const element of Array.from(doc.querySelectorAll<HTMLElement>("[style]"))) {
    const style = element.getAttribute("style");
    if (style) {
      element.setAttribute("style", rewriteCssUrls(style, resolveResourceUrl));
    }
  }

  for (const style of Array.from(doc.querySelectorAll<HTMLStyleElement>("style"))) {
    style.textContent = rewriteCssUrls(style.textContent ?? "", resolveResourceUrl);
  }

  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function rewriteUrlAttribute(
  doc: Document,
  selector: string,
  attribute: string,
  resolveResourceUrl: (value: string) => string
) {
  for (const element of Array.from(doc.querySelectorAll<HTMLElement>(selector))) {
    const value = element.getAttribute(attribute);
    if (value) {
      element.setAttribute(attribute, resolveResourceUrl(value));
    }
  }
}

function rewriteSrcset(srcset: string, resolveResourceUrl: (value: string) => string): string {
  return srcset
    .split(",")
    .map((candidate) => {
      const trimmed = candidate.trim();
      const match = trimmed.match(/^(\S+)(\s+.+)?$/);
      if (!match) {
        return candidate;
      }

      return `${resolveResourceUrl(match[1])}${match[2] ?? ""}`;
    })
    .join(", ");
}

function rewriteCssUrls(css: string, resolveResourceUrl: (value: string) => string): string {
  return css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/g, (_match, doubleQuoted, singleQuoted, unquoted) => {
    const rawValue = doubleQuoted ?? singleQuoted ?? unquoted ?? "";
    const resolved = resolveResourceUrl(rawValue.trim());
    return `url("${resolved.replace(/"/g, "%22")}")`;
  });
}

function resolveVaultResourceUrl(value: string, basePath: string, plugin: Plugin): string {
  const trimmed = value.trim();
  if (!trimmed || isExternalOrSpecialUrl(trimmed)) {
    return value;
  }

  const { path, suffix } = splitUrlSuffix(trimmed);
  if (!path || isExternalOrSpecialUrl(path)) {
    return value;
  }

  const vaultPath = normalizePath(path.startsWith("/") ? path.slice(1) : `${basePath}/${path}`);
  const target = plugin.app.vault.getAbstractFileByPath(vaultPath);
  if (!(target instanceof TFile)) {
    return value;
  }

  return `${plugin.app.vault.getResourcePath(target)}${suffix}`;
}

function splitUrlSuffix(value: string): { path: string; suffix: string } {
  const suffixIndex = value.search(/[?#]/);
  if (suffixIndex === -1) {
    return { path: value, suffix: "" };
  }

  return {
    path: value.slice(0, suffixIndex),
    suffix: value.slice(suffixIndex)
  };
}

function isExternalOrSpecialUrl(value: string): boolean {
  return (
    value.startsWith("#") ||
    value.startsWith("//") ||
    /^[a-z][a-z0-9+.-]*:/i.test(value)
  );
}

function getParentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

function measureDocumentWidth(doc: Document): number {
  return Math.max(
    doc.documentElement.scrollWidth,
    doc.body.scrollWidth,
    doc.documentElement.offsetWidth,
    doc.body.offsetWidth,
    doc.documentElement.getBoundingClientRect().width,
    doc.body.getBoundingClientRect().width,
    1
  );
}

function measureContentWidth(doc: Document): number {
  const bodyRect = doc.body.getBoundingClientRect();
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;

  for (const element of Array.from(doc.body.querySelectorAll<HTMLElement>("*"))) {
    const rect = element.getBoundingClientRect();
    const style = doc.defaultView?.getComputedStyle(element);

    if (
      rect.width === 0 ||
      rect.height === 0 ||
      style?.display === "none" ||
      style?.visibility === "hidden"
    ) {
      continue;
    }

    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
  }

  if (Number.isFinite(left) && Number.isFinite(right)) {
    return Math.max(right - Math.min(left, bodyRect.left), 1);
  }

  return measureDocumentWidth(doc);
}

function measureDocumentHeight(doc: Document): number {
  return Math.max(
    doc.documentElement.scrollHeight,
    doc.body.scrollHeight,
    doc.documentElement.offsetHeight,
    doc.body.offsetHeight,
    1
  );
}

interface EmbedContext {
  containerEl: HTMLElement;
}

interface EmbedRegistry {
  registerExtensions(
    extensions: string[],
    factory: (context: EmbedContext, file: TFile, subpath: string | null) => HtmlEmbedComponent
  ): void;
  unregisterExtensions(extensions: string[]): void;
}

interface AppWithEmbedRegistry {
  embedRegistry: EmbedRegistry;
}
