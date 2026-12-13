module.exports = function memoryState() {
    const values = {};
    return {
        read: name => JSON.parse(JSON.stringify(values[name] || {})),
        write: (name, data) => { values[name] = JSON.parse(JSON.stringify(data)); },
    };
};
