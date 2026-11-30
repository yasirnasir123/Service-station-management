export class Node {
  constructor(bookingId) {
    this.bookingId = bookingId;
    this.next = null;
  }
}

export class LinkedListQueue {
  constructor() {
    this.head = null;
    this.tail = null;
    this.length = 0;
  }
  enqueue(bookingId) {
    const node = new Node(bookingId);
    if (this.tail) this.tail.next = node;
    else this.head = node;
    this.tail = node;
    this.length++;
  }
  peek() {
    return this.head?.bookingId ?? null;
  }
  dequeue() {
    if (!this.head) return null;
    const id = this.head.bookingId;
    this.head = this.head.next;
    if (!this.head) this.tail = null;
    this.length--;
    return id;
  }
  find(id) {
    for (let node = this.head; node; node = node.next)
      if (node.bookingId === id) return node;
    return null;
  }
  remove(id) {
    if (this.head?.bookingId === id) {
      this.dequeue();
      return true;
    }
    for (let node = this.head; node?.next; node = node.next) {
      if (node.next.bookingId === id) {
        if (this.tail === node.next) this.tail = node;
        node.next = node.next.next;
        this.length--;
        return true;
      }
    }
    return false;
  }
  *[Symbol.iterator]() {
    for (let node = this.head; node; node = node.next) yield node.bookingId;
  }
}
