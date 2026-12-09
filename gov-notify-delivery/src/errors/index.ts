export class RetryableProcessingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryableProcessingError';
  }
}

export class FatalEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FatalEventError';
  }
}
