// Tables that become stacked rows on phones (.stack-t in base.css): each cell gets its column's
// heading in data-l, which the stacked layout shows in front of it.
export function labelStackedTables(root = document) {
  for (const c of root.querySelectorAll('.stack-t td:not([data-l])')) {
    let i = 0, p = c;
    while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').querySelector('tr').children[i]?.textContent || '';
  }
}
