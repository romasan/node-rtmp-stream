module.exports = function memoryState() {
    const values = {};
    const logouts = [];
    return {
        saveLogout: (auth, event) => { values.auth = JSON.parse(JSON.stringify(auth)); logouts.push(event); },
        getLogoutTokens: () => [...new Set(logouts.map(event => event.token))],
        read: name => JSON.parse(JSON.stringify(values[name] || {})),
        write: (name, data) => { values[name] = JSON.parse(JSON.stringify(data)); },
    };
};
