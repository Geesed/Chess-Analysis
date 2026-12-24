// Moves with branches: every line tried from a position, for the explore board.
// A node is { move, fen, parent, kids, next }: kids[0] is the main continuation, next the one looked at last.
import { Chess } from './chessutil.js';

export class MoveTree {
  constructor(fen) {
    this.root = { move: null, fen, parent: null, kids: [] };
    this.path = [this.root]; // the line on the board, to its end
  }

  /** The node after `move` (verbose, from chess.js), new or not. */
  add(node, move) {
    let kid = node.kids.find((k) => k.move.lan === move.lan);
    if (!kid) node.kids.push((kid = { move, fen: move.after, parent: node, kids: [] }));
    return kid;
  }

  /** Make the line through this node the one on the board. Returns how many moves deep the node is. */
  go(node) {
    const up = [];
    for (let n = node; n; n = n.parent) {
      if (n.parent) n.parent.next = n;
      up.unshift(n);
    }
    const ply = up.length - 1;
    for (let n = node.next || node.kids[0]; n; n = n.next || n.kids[0]) up.push(n);
    this.path = up;
    return ply;
  }

  main() {
    const out = [this.root];
    while (out.at(-1).kids[0]) out.push(out.at(-1).kids[0]);
    return out;
  }

  isMain(node) {
    for (let n = node; n.parent; n = n.parent) if (n.parent.kids[0] !== n) return false;
    return true;
  }

  promote(node) {
    for (let n = node; n.parent; n = n.parent) n.parent.kids = [n, ...n.parent.kids.filter((k) => k !== n)];
  }

  /** Drop a move and everything after it. Returns the node before it. */
  remove(node) {
    const { parent } = node;
    parent.kids = parent.kids.filter((k) => k !== node);
    if (parent.next === node) delete parent.next;
    return parent;
  }

  /** Every line off the main one, whole: [{ base, moves: [lan], text }], base being the main position it leaves from. */
  sideLines() {
    const out = [];
    const walk = (node, base, moves, texts) => {
      const m = [...moves, node.move.lan];
      const t = node.note?.text ? [...texts, `${node.move.san}: ${node.note.text}`] : texts;
      if (!node.kids.length) out.push({ base, moves: m, text: t.join(' ') });
      for (const k of node.kids) walk(k, base, m, t);
    };
    this.main().forEach((n, i) => n.kids.slice(1).forEach((k) => walk(k, i, [], [])));
    return out;
  }

  /** at: the node to come back to. */
  toJSON(at = this.root) {
    const pack = (n) => ({ ...(n.move && { m: n.move.lan }), ...(n.note && { n: n.note }), ...(n.kids.length && { k: n.kids.map(pack) }) });
    const cursor = [];
    for (let n = at; n.parent; n = n.parent) cursor.unshift(n.parent.kids.indexOf(n));
    return { fen: this.root.fen, tree: pack(this.root), at: cursor };
  }

  /** Returns { tree, at }. Throws when the data makes no sense. */
  static fromJSON({ fen, tree: packed, at = [] }) {
    const tree = new MoveTree(new Chess(fen).fen());
    const unpack = (node, p) => {
      if (p.n) node.note = p.n;
      for (const k of p.k || []) unpack(tree.add(node, new Chess(node.fen).move(k.m)), k);
    };
    unpack(tree.root, packed);
    let node = tree.root;
    for (const i of at) node = node.kids[i] || node;
    return { tree, at: node };
  }
}
