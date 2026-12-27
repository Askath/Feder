// Only the UUID of an already committed note may cross IPC with this conflict.
class CreationChanged extends Error {
  constructor(id) {
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
    )
      throw Error('Invalid creation receipt');
    super('CREATION_CHANGED: ' + id);
    this.createdId = id;
    this.definitive = true;
  }
}
module.exports = { CreationChanged };
