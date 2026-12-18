type Row = Record<string, any>;

// Resolve only through this response's authorized rows, after collecting every page.
// Keep IDs as decimal strings so large item IDs remain distinct.
export function groupAssetLocations(rows: Row[]): Row[] {
  const byId = new Map(rows.filter(row => row.item_id).map(row => [String(row.item_id), row]));
  const roots = new Map<Row, Row>();
  return rows.map(item => {
    const parent = byId.get(String(item.location_id));
    if (!parent) return item;
    const path = new Set<Row>();
    let root = item;
    while (!roots.has(root)) {
      if (path.has(root)) return item;
      path.add(root);
      const next = byId.get(String(root.location_id));
      if (!next) break;
      root = next;
    }
    root = roots.get(root) ?? root;
    for (const node of path) roots.set(node, root);
    return {
      ...item,
      parent_id: String(parent.item_id),
      contained_in: parent.custom_name || parent.item_type_name,
      parent_type_id: parent.type_id,
      location_id: root.location_id,
      structure_name: root.structure_name,
      location_name: root.location_name,
      location_asset_type_name: root.location_asset_type_name,
      location_asset_type_id: root.location_asset_type_id,
      location_type: root.location_type,
      location_flag: root.location_flag,
      hangar_name: root.hangar_name,
      corporation_office: root.corporation_office,
    };
  });
}
