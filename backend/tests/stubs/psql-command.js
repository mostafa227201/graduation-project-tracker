function psqlCommand() {
  return (process.env.TEST_PSQL || 'docker exec -i gpt-test-db psql').split(' ').filter(Boolean);
}
module.exports = { psqlCommand };
