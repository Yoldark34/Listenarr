/*
 * Listenarr - Audiobook Management System
 * Copyright (C) 2024-2026 Listenarr Contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */
using System.Net;
using System.Text.Json.Nodes;

using Xunit;

namespace Listenarr.BackendIntegrationTests;

/// <summary>
/// Starting a Library Import scan: the browser names the job with a UUID it makes, and knows it by that UUID only.
/// </summary>
[Trait("Name", "UnmatchedScanStartTests")]
[Trait("Category", "BackendIntegration")]
public sealed class UnmatchedScanStartTests : BackendIntegrationTests
{
    private const string CommandsPath = "/api/v1/job-events/commands";
    private const int MaxJoinAttempts = 10;

    private async Task<JsonNode> StartAsync(int rootFolderId, Guid jobExternalId, bool resend)
    {
        using var response = await StartResponseAsync(rootFolderId, jobExternalId, resend);
        return JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
    }

    private Task<HttpResponseMessage> StartResponseAsync(int rootFolderId, Guid jobExternalId, bool resend) =>
        Host.SendAsync(
            HttpMethod.Post,
            CommandsPath,
            Command(
                "start",
                new JsonObject { ["rootFolderId"] = rootFolderId, ["jobExternalId"] = jobExternalId.ToString() },
                resend));

    private static JsonObject Command(string command, JsonObject payload, bool resend) =>
        new()
        {
            ["browserId"] = "6f1f6d2a-3c3e-4b8a-9d57-0a1b2c3d4e5f",
            ["sessionId"] = "0c4b8e1a-52d7-4f3b-8a69-1e2d3c4b5a69",
            ["jobType"] = "UnmatchedScan",
            ["command"] = command,
            ["resend"] = resend,
            ["payload"] = payload,
        };

    [Fact]
    public async Task ScanUnmatched_SentTwiceWithTheBrowsersJobExternalId_AnswersThatUUID_NeverAJobId()
    {
        var importRootId = (int)(await Host.GetRootFolderAsync(BackendIntegrationHost.ImportRootName))["id"]!;
        var path = $"/api/v1/rootfolders/{importRootId}/scan-unmatched";
        var jobExternalId = Guid.NewGuid().ToString();

        var first = await Host.SendJsonAsync(HttpMethod.Post, path, new JsonObject { ["jobExternalId"] = jobExternalId });
        var again = await Host.SendJsonAsync(HttpMethod.Post, path, new JsonObject { ["jobExternalId"] = jobExternalId });
        var status = await Host.GetJsonAsync($"/api/v1/rootfolders/unmatched-jobs/{jobExternalId}");

        foreach (var answer in new[] { first, again, status })
        {
            Assert.Equal(jobExternalId, (string?)answer["jobExternalId"]);
            Assert.Null(answer["jobId"]);
        }
        // How the start went: its own job, so it runs or waits, never joined; the same start again is still its own
        Assert.Contains((string?)first["outcome"], new[] { "started", "queued" });
        Assert.Contains((string?)again["outcome"], new[] { "started", "queued" });
    }

    // A start of a folder already scanned under another id joins that scan, and says which one blocks it
    [Fact]
    public async Task ScanUnmatched_TheFolderAlreadyScannedUnderAnotherId_AnswersJoinedWithTheFirstScansId()
    {
        var importRootId = (int)(await Host.GetRootFolderAsync(BackendIntegrationHost.ImportRootName))["id"]!;
        var path = $"/api/v1/rootfolders/{importRootId}/scan-unmatched";
        var first = Guid.NewGuid().ToString();

        var started = await Host.SendJsonAsync(HttpMethod.Post, path, new JsonObject { ["jobExternalId"] = first });
        var joined = await Host.SendJsonAsync(HttpMethod.Post, path, new JsonObject { ["jobExternalId"] = Guid.NewGuid().ToString() });

        // The scan may already have ended on a small folder: then it is a new start, not a join
        if ((string?)joined["outcome"] == "joined")
        {
            Assert.Equal(first, (string?)joined["jobExternalId"]);
            Assert.NotNull(joined["blockedBy"]?["rootFolderPath"]);
            Assert.NotNull(joined["blockedBy"]?["startedAt"]);
        }
        Assert.Equal(first, (string?)started["jobExternalId"]);
    }

    // The joining start's answer was lost while the joined scan ended: its resend is told how that scan ended and
    // starts nothing, and the first send of that id is a reused id
    [Fact]
    public async Task JobEventsStart_AJoiningStartResentAfterTheJoinedScanEnded_IsTold409JobEnded_NamingThatScan()
    {
        var importRootId = (int)(await Host.GetRootFolderAsync(BackendIntegrationHost.ImportRootName))["id"]!;
        Guid? scan = null;
        var joiner = Guid.Empty;
        // Two starts at once: the gate lets one create the scan and the other join it. A scan of a small folder
        // may have ended before the second start, which then starts its own: try again
        for (var attempt = 0; attempt < MaxJoinAttempts && scan == null; attempt++)
        {
            var ids = new[] { Guid.NewGuid(), Guid.NewGuid() };
            var answers = await Task.WhenAll(ids.Select(id => StartAsync(importRootId, id, resend: false)));
            for (var index = 0; index < ids.Length; index++)
            {
                if ((string?)answers[index]["outcome"] != "joined") continue;
                scan = Guid.Parse((string)answers[index]["jobExternalId"]!);
                joiner = ids[index];
            }
        }

        Assert.NotNull(scan);
        using var cancel = await Host.SendAsync(
            HttpMethod.Post,
            CommandsPath,
            Command("cancel", new JsonObject { ["jobExternalId"] = scan.ToString() }, resend: false));
        Assert.Equal(HttpStatusCode.OK, cancel.StatusCode);

        using var resent = await StartResponseAsync(importRootId, joiner, resend: true);
        using var first = await StartResponseAsync(importRootId, joiner, resend: false);

        Assert.Equal(HttpStatusCode.Conflict, resent.StatusCode);
        var ended = JsonNode.Parse(await resent.Content.ReadAsStringAsync())!;
        Assert.Equal("job_ended", (string?)ended["code"]);
        Assert.Equal(joiner.ToString(), (string?)ended["details"]!["jobExternalId"]);
        Assert.Equal(scan.ToString(), (string?)ended["details"]!["scanJobExternalId"]);
        // Canceled by the cancel above, unless the scan completed first
        Assert.Contains((string?)ended["details"]!["status"], new[] { "Canceled", "Completed", "Failed" });
        Assert.Equal(HttpStatusCode.Conflict, first.StatusCode);
        Assert.Equal("job_id_conflict", (string?)JsonNode.Parse(await first.Content.ReadAsStringAsync())!["code"]);
    }

    // The page failed a start the server never answered: the job is Failed for good, and the late start is refused
    [Fact]
    public async Task FailUnmatchedScan_BeforeItsStart_RefusesTheLateStartWithAConflict()
    {
        var importRootId = (int)(await Host.GetRootFolderAsync(BackendIntegrationHost.ImportRootName))["id"]!;
        var jobExternalId = Guid.NewGuid().ToString();

        var failed = await Host.SendJsonAsync(
            HttpMethod.Post,
            $"/api/v1/rootfolders/unmatched-jobs/{jobExternalId}/fail",
            new JsonObject { ["reason"] = "start-unanswered" });
        using var lateStart = await Host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/rootfolders/{importRootId}/scan-unmatched",
            new JsonObject { ["jobExternalId"] = jobExternalId });
        var status = await Host.GetJsonAsync($"/api/v1/rootfolders/unmatched-jobs/{jobExternalId}");

        Assert.Equal("Failed", (string?)failed["status"]);
        Assert.Equal(HttpStatusCode.Conflict, lateStart.StatusCode);
        var conflict = JsonNode.Parse(await lateStart.Content.ReadAsStringAsync())!;
        Assert.Equal("unmatched_scan_job_ended", (string?)conflict["code"]);
        Assert.Equal("Failed", (string?)conflict["status"]);
        Assert.Equal("start-unanswered", (string?)conflict["errorReason"]);
        Assert.Equal("Failed", (string?)status["status"]);
        Assert.Equal("start-unanswered", (string?)status["errorReason"]);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("scan-failed")]
    [InlineData("because")]
    public async Task FailUnmatchedScan_WithAReasonAPageMayNotSend_IsABadRequest(string? reason)
    {
        using var response = await Host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/rootfolders/unmatched-jobs/{Guid.NewGuid()}/fail",
            reason == null ? new JsonObject() : new JsonObject { ["reason"] = reason });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("unmatched_scan_fail_reason_invalid", (string?)JsonNode.Parse(await response.Content.ReadAsStringAsync())!["code"]);
    }

    // The job external id is the start's idempotency key: a start without one is refused
    [Theory]
    [InlineData(null)]
    [InlineData("{}")]
    [InlineData("not-a-uuid")]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    public async Task ScanUnmatched_WithoutAValidJobExternalId_IsABadRequest(string? jobExternalId)
    {
        var importRootId = (int)(await Host.GetRootFolderAsync(BackendIntegrationHost.ImportRootName))["id"]!;

        using var response = await Host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/rootfolders/{importRootId}/scan-unmatched",
            jobExternalId switch
            {
                null => null,
                "{}" => new JsonObject(),
                _ => new JsonObject { ["jobExternalId"] = jobExternalId }
            });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
