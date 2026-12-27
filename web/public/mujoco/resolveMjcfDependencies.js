export async function resolveMjcfDependencies(rootRel, readXml, hasAsset) {
  const visited = new Set();
  async function loadXmlRecursive(relPath) {

    if (visited.has(relPath)) return;
    visited.add(relPath);
    const xmlText = await readXml(relPath);
    if (xmlText == null) {
      throw new Error(`Missing referenced XML in scene: ${relPath}`);
    }

    // Parse and find dependencies

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, "application/xml");

    // Resolve <include file="..."/>
    const includes = Array.from(doc.querySelectorAll("include[file]"));
    for (const inc of includes) {
      const file = inc.getAttribute("file");
      if (!file) continue;
      const includePath = joinRelative(relPath, file);
      await loadXmlRecursive(includePath);
    }

    // Resolve <asset> file references (mesh, texture, hfield, skin)
    // Respect optional compiler directories: meshdir, texturedir, skindir, hfielddir.
    const compilerEl = doc.querySelector("compiler");
    const meshdir = compilerEl?.getAttribute("meshdir") || "assets";
    const texturedir = compilerEl?.getAttribute("texturedir") || meshdir;
    const skindir = compilerEl?.getAttribute("skindir") || meshdir;
    const hfielddir = compilerEl?.getAttribute("hfielddir") || texturedir;

    const dirForTag = (tagName) => {
      switch (tagName) {
        case "mesh":
          return meshdir;
        case "texture":
          return texturedir;
        case "skin":
          return skindir;
        case "hfield":
          return hfielddir;
        default:
          return meshdir;
      }
    };

    const binaryExts = [
      ".png",
      ".jpg",
      ".jpeg",
      ".bmp",
      ".gif",
      ".tga",
      ".dds",
      ".ktx",
      ".ktx2",
      ".hdr",
      ".exr",
      ".obj",
      ".stl",
      ".ply",
      ".glb",
      ".gltf",
      ".skn",
      ".bin",
    ];

    const assetSelectors = [
      "mesh[file]",
      "texture[file]",
      "hfield[file]",
      "skin[file]",
    ];
    for (const sel of assetSelectors) {
      const nodes = Array.from(doc.querySelectorAll(sel));
      for (const n of nodes) {
        const file = n.getAttribute("file");
        if (!file) continue;

        const tag = n.tagName.toLowerCase();
        const baseDir = dirForTag(tag);
        const combined = baseDir ? `${baseDir.replace(/\/+$/, "")}/${file}` : file;
        const assetRel = joinRelative(relPath, combined);
        if (!hasAsset(assetRel, n)) {
          // Require assets to have been provided by caller
          throw new Error(`Missing referenced asset in scene: ${assetRel}`);
        }
      }
    }
  }

  // Helper to resolve relative paths based on current XML file location
  function joinRelative(currentRelPath, relative) {
    if (
      relative.startsWith("/") ||
      relative.startsWith("./") ||
      relative.startsWith("../")
    ) {
      const baseParts = currentRelPath.split("/");
      baseParts.pop();
      const relParts = relative.split("/");
      const stack = baseParts;
      for (const part of relParts) {
        if (part === "." || part === "") continue;
        if (part === "..") stack.pop();
        else stack.push(part);
      }
      return stack.join("/");
    }
    // simple same-folder reference
    const baseParts = currentRelPath.split("/");
    baseParts.pop();
    return [...baseParts, relative].join("/");
  }

  await loadXmlRecursive(rootRel);
}
