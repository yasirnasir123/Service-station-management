import { LinkedListQueue } from "../utils/linked-list.js";
import { cents } from "../utils/format.js";
export class ApiAdapter {
  constructor() {
    this.csrf = "";
    this.queue = new LinkedListQueue();
    this.data = { bookings: [], payments: [] };
  }
  async workspace() {
    const data = await this.request("/workspace");
    this.data = data;
    return data;
  }
  balance(id) {
    const b = this.data.bookings.find((b) => b.BookingID === Number(id));
    return (
      cents(b?.TotalAmount || 0) -
      this.data.payments
        .filter((p) => p.BookingID === Number(id) && p.PaymentStatus === "Paid")
        .reduce((n, p) => n + cents(p.Amount), 0)
    );
  }
  async saveBooking(body, id) {
    return this.save("bookings", body, id);
  }
  async transition(id, status) {
    return this.request("/bookings/" + id + "/status", {
      method: "POST",
      body: JSON.stringify({ Status: status }),
    });
  }
  async issue(id, discount) {
    return this.request("/bookings/" + id + "/invoice", {
      method: "POST",
      body: JSON.stringify({ Discount: discount }),
    });
  }
  async pay(body) {
    return this.request("/payments", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }
  async paymentStatus(id, status) {
    return this.request("/payments/" + id + "/status", {
      method: "POST",
      body: JSON.stringify({ PaymentStatus: status }),
    });
  }
  async stock(id, quantity, direction) {
    return this.request("/inventory/" + id + "/adjustments", {
      method: "POST",
      body: JSON.stringify({ Quantity: quantity, Direction: direction }),
    });
  }
  async refreshQueue() {
    const data = await this.request("/queue");
    this.queue = new LinkedListQueue();
    for (const id of data.ids) this.queue.enqueue(id);
  }
  async enqueueBooking(id) {
    return this.request("/queue", {
      method: "POST",
      body: JSON.stringify({ BookingID: id }),
    });
  }
  async removeFromQueue(id) {
    return this.request("/queue/" + id, { method: "DELETE" });
  }
  async startNextJob() {
    return this.request("/queue/start", { method: "POST", body: "{}" });
  }
  async request(path, options = {}) {
    const response = await fetch("/api" + path, {
      ...options,
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": this.csrf,
        ...options.headers,
      },
    });
    const body = await response.json();
    if (!response.ok) throw Error(body.error || "Request failed");
    return body;
  }
  async login(username, password) {
    await this.request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    return this.me();
  }
  async me() {
    const result = await this.request("/auth/me");
    this.csrf = result.csrf;
    return result.user;
  }
  async logout() {
    await this.request("/auth/logout", { method: "POST" });
    this.csrf = "";
    this.queue = new LinkedListQueue();
    this.data = { bookings: [], payments: [] };
  }
  async list(kind, options = {}) {
    return this.request("/" + kind + "?" + new URLSearchParams(options));
  }
  async all(kind, options = {}) {
    let rows = [],
      page = 1;
    for (;;) {
      const result = await this.list(kind, { ...options, page, limit: 100 });
      rows.push(...result.data);
      if (rows.length >= result.total) break;
      page++;
    }
    return rows;
  }
  async get(kind, id) {
    return this.request("/" + kind + "/" + id);
  }
  async save(kind, data, id) {
    return this.request("/" + kind + (id ? "/" + id : ""), {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(data),
    });
  }
  async archive(kind, id) {
    return this.request("/" + kind + "/" + id, { method: "DELETE" });
  }
}
