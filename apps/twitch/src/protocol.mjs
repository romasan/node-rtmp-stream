// Read the shared protobuf schema without runtime code generation (Twitch CSP).
import schema from './schema.cjs';
const types = schema.nested.rtmpstream.nested;
const utf8 = new TextDecoder();
class Reader {
    constructor(bytes) { this.bytes = bytes; this.pos = 0; this.len = bytes.length; }
    static create(bytes) { return new Reader(bytes); }
    varint() {
        let value = 0, factor = 1;
        for (let index = 0; index < 10; index++) {
            if (this.pos >= this.len) throw new Error('Truncated protobuf value');
            const byte = this.bytes[this.pos++]; value += (byte & 127) * factor;
            if (!(byte & 128)) { if (!Number.isSafeInteger(value)) throw new Error('Unsafe protobuf integer'); return value; }
            factor *= 128;
        }
        throw new Error('Invalid protobuf varint');
    }
    uint32() { const value = this.varint(); if (value > 0xffffffff) throw new Error('Invalid uint32'); return value; }
    uint64() { return this.varint(); }
    sint32() { const value = this.uint32(); return value % 2 ? -(value + 1) / 2 : value / 2; }
    sint64() { const value = this.varint(); return value % 2 ? -(value + 1) / 2 : value / 2; }
    bool() { return Boolean(this.varint()); }
    string() { const size = this.uint32(), end = this.pos + size; if (end > this.len) throw new Error('Truncated protobuf string'); const value = utf8.decode(this.bytes.subarray(this.pos, end)); this.pos = end; return value; }
    skipType(wire) {
        if (wire === 0) { this.varint(); return; }
        if (wire === 1) this.pos += 8;
        else if (wire === 2) { const size = this.uint32(); this.pos += size; }
        else if (wire === 5) this.pos += 4;
        else throw new Error('Unsupported protobuf wire type');
        if (this.pos > this.len) throw new Error('Truncated protobuf field');
    }
}
const fieldMaps = new Map();
function decode(type, reader, end) {
    let fields = fieldMaps.get(type);
    if (!fields) { fields = new Map(Object.entries(types[type].fields).map(([name, field]) => [field.id, { name, ...field }])); fieldMaps.set(type, fields); }
    const result = {};
    while (reader.pos < end) {
        const tag = reader.uint32(), field = fields.get(tag >>> 3);
        if (!field) { reader.skipType(tag & 7); continue; }
        let value;
        if (types[field.type]) {
            const limit = reader.uint32() + reader.pos;
            if (limit > end) throw new Error('Invalid protobuf message size');
            value = decode(field.type, reader, limit);
        } else {
            value = reader[field.type]();
            if (field.type.endsWith('64')) value = Number(value);
        }
        result[field.name] = value;
    }
    if (reader.pos !== end) throw new Error('Invalid protobuf boundary');
    return result;
}
function decodeFrame(bytes) {
    const reader = Reader.create(bytes);
    const frame = decode('WsMessage', reader, reader.len);
    if (frame.drawPix) frame.drawPix.color = `#${(frame.drawPix.color || 0).toString(16).padStart(6, '0')}`;
    return frame;
}
function encodePixel(x, y, color, requestId) {
    const payload = [];
    const varint = (output, value) => {
        while (value > 127) { output.push((value % 128) | 128); value = Math.floor(value / 128); }
        output.push(value);
    };
    const signed = value => value < 0 ? -value * 2 - 1 : value * 2;
    payload.push(8); varint(payload, signed(x)); payload.push(16); varint(payload, signed(y));
    const text = new TextEncoder().encode(color); payload.push(26); varint(payload, text.length); payload.push(...text);
    payload.push(32); varint(payload, requestId);
    const frame = [66]; varint(frame, payload.length); frame.push(...payload);
    return new Uint8Array(frame);
}
export { decodeFrame, encodePixel };
