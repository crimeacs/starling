# Assignment

A bird should not have to ask what you want. Say these in the message of the dispatch, each as a labelled line. Leave one out only when it does not apply.

Outcome: what is true when this slice is done, the evidence to return, and by when.
Role: builder, explorer, judge or helper, and what the assignee may decide or change.
First: what comes first among the things it holds, what can wait, and what waits on this.
Ask: the bird, message or file that knows this area, and when to involve someone else.
Report as: how you want the result (a sha, a path, a render) and what you will check.
Not yours: what to leave alone.

`./starling dispatch --task "<title>" -- "<these lines>"` sends the task as you wrote it. If it has no `Outcome:` line, it prints one line of advice.

## Example

Outcome: a test that reproduces the duplicate events on reconnect and a fix that passes it, today.
Role: builder; the reconnect logic is yours to change.
First: this, before your docs pass; the release cut waits on it.
Ask: @tarn wrote the event log (#412); bring in the API owner if your fix changes delivery guarantees.
Report as: CANDIDATE with the cause first, then the sha for judging.
Not yours: the server's retry code.
